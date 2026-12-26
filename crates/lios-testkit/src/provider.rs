use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use serde_json::{Value, json};

#[derive(Debug, Clone)]
pub struct Recorded {
    pub method: String,
    pub path: String,
    pub body: Value,
    pub authorization: Option<String>,
}

/// A scripted model endpoint bound to loopback. The reply is a deterministic function of the last user message,
/// streamed in word-sized deltas so a UI has something to render. It proves transport and workflow, never quality.
pub struct Provider {
    addr: SocketAddr,
    recorded: Arc<Mutex<Vec<Recorded>>>,
    stop: Arc<AtomicBool>,
    holds: Holds,
    flaky: Arc<std::sync::atomic::AtomicUsize>,
    limits: Limits,
    /// While set, a request that brings a tool's result answers 503: the step is done and the turn fails after it.
    pub broken_after_tools: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

/// Accounts at their usage limit: the key, how many requests it still answers, and the seconds until it works again (told, not kept).
type Limits = Arc<Mutex<Vec<(String, usize, u64)>>>;

/// Replies the provider has been told to keep back (see [`Provider::hold_replies_where`]).
type Holds = Arc<Mutex<Vec<Arc<Hold>>>>;

struct Hold {
    matches: Box<dyn Fn(&Value) -> bool + Send + Sync>,
    released: Mutex<bool>,
    changed: Condvar,
    /// How many requests have arrived and are being kept back.
    waiting: Mutex<usize>,
}

/// While it lives, the provider answers no request the hold matches (it reads the request and records it, then waits). Dropping it lets
/// them all through. Lets a test fix the order in which two concurrent engine requests are answered, which the engine alone does not.
pub struct ReplyHold(Arc<Hold>);

impl ReplyHold {
    /// Waits until a request that the hold keeps back has arrived, so a test knows the engine is really waiting on the answer.
    pub fn wait_for_a_request(&self, timeout: Duration) -> bool {
        let deadline = std::time::Instant::now() + timeout;
        while std::time::Instant::now() < deadline {
            if *self.0.waiting.lock().unwrap_or_else(|p| p.into_inner()) > 0 {
                return true;
            }
            thread::sleep(Duration::from_millis(5));
        }
        false
    }
}

impl Drop for ReplyHold {
    fn drop(&mut self) {
        *self.0.released.lock().unwrap_or_else(|p| p.into_inner()) = true;
        self.0.changed.notify_all();
    }
}

/// A request a helper (the engine's `task` agent) makes: its last message is the assignment the engine wraps around the job.
pub fn is_helper_request(body: &Value) -> bool {
    last_role(body) == Some("user") && last_user_text(body).contains("Complete assignment thoroughly:")
}

/// A request that answers a tool's result, as the parent's request after it started a helper does.
pub fn answers_a_tool_result(body: &Value) -> bool {
    last_role(body) == Some("tool")
}

impl Provider {
    pub fn start() -> io::Result<Self> {
        crate::isolate_home();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let holds: Holds = Arc::default();
        let flaky: Arc<std::sync::atomic::AtomicUsize> = Arc::default();
        let limits: Limits = Arc::default();
        let broken: Arc<AtomicBool> = Arc::default();
        let broken_after_tools = Arc::clone(&broken);
        let (log, flag, gate, fails, used) = (Arc::clone(&recorded), Arc::clone(&stop), Arc::clone(&holds), Arc::clone(&flaky), Arc::clone(&limits));
        let thread = thread::spawn(move || {
            while !flag.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let log = Arc::clone(&log);
                        let gate = Arc::clone(&gate);
                        let fails = Arc::clone(&fails);
                        let used = Arc::clone(&used);
                        let broken = Arc::clone(&broken);
                        thread::spawn(move || {
                            let _ = serve(stream, &log, &gate, &fails, &broken, &used);
                        });
                    }
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5))
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(Self {
            addr,
            recorded,
            stop,
            holds,
            flaky,
            limits,
            broken_after_tools,
            thread: Some(thread),
        })
    }

    /// The account with this key answers `more` requests and is then at its usage limit; it says that it works again after `seconds`.
    pub fn limit_account(&self, key: &str, more: usize, seconds: u64) {
        self.lift_limit(key);
        self.limits.lock().unwrap_or_else(|p| p.into_inner()).push((key.to_owned(), more, seconds));
    }

    /// The account works again.
    pub fn lift_limit(&self, key: &str) {
        self.limits.lock().unwrap_or_else(|p| p.into_inner()).retain(|(k, ..)| k != key);
    }

    /// Keeps back the reply to every request `matches` says yes to, until the returned guard is dropped (or 60 s have passed, so a test that
    /// forgets cannot hang the engine for good). Requests already answered are not affected; the held ones are still recorded as they arrive.
    pub fn hold_replies_where(&self, matches: impl Fn(&Value) -> bool + Send + Sync + 'static) -> ReplyHold {
        let hold = Arc::new(Hold { matches: Box::new(matches), released: Mutex::new(false), changed: Condvar::new(), waiting: Mutex::new(0) });
        self.holds.lock().unwrap_or_else(|p| p.into_inner()).push(Arc::clone(&hold));
        ReplyHold(hold)
    }

    pub fn base_url(&self) -> String {
        format!("http://{}/v1", self.addr)
    }

    pub fn requests(&self) -> Vec<Recorded> {
        self.recorded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

impl Drop for Provider {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn serve(stream: TcpStream, log: &Mutex<Vec<Recorded>>, holds: &Mutex<Vec<Arc<Hold>>>, flaky: &std::sync::atomic::AtomicUsize, broken: &AtomicBool, limits: &Mutex<Vec<(String, usize, u64)>>) -> io::Result<()> {
    stream.set_nonblocking(false)?; // macOS: taken over from the listener
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut writer = stream.try_clone()?;
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut parts = request_line.split_whitespace();
    let (Some(method), Some(path)) = (parts.next(), parts.next()) else {
        return Ok(());
    };
    let (method, path) = (method.to_owned(), path.to_owned());
    let mut length = 0usize;
    let mut authorization = None;
    loop {
        let mut header = String::new();
        reader.read_line(&mut header)?;
        let header = header.trim_end();
        if header.is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().unwrap_or(0);
        } else if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("authorization")
        {
            authorization = Some(value.trim().to_owned());
        }
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let limited = if method == "POST" { at_its_limit(authorization.as_deref(), limits) } else { None };
    log.lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .push(Recorded {
            method: method.clone(),
            path: path.clone(),
            body: body.clone(),
            authorization,
        });

    if method == "POST" {
        let mine: Vec<Arc<Hold>> = holds.lock().unwrap_or_else(|p| p.into_inner()).iter().filter(|hold| (hold.matches)(&body)).cloned().collect();
        for hold in mine {
            *hold.waiting.lock().unwrap_or_else(|p| p.into_inner()) += 1;
            let released = hold.released.lock().unwrap_or_else(|p| p.into_inner());
            let _ = hold.changed.wait_timeout_while(released, Duration::from_secs(60), |released| !*released);
            *hold.waiting.lock().unwrap_or_else(|p| p.into_inner()) -= 1;
        }
    }

    match (method.as_str(), path.trim_end_matches('/')) {
        ("POST", "/v1/chat/completions") => {
            if let Some(seconds) = limited {
                let text = r#"{"error":{"message":"You have reached your usage limit.","type":"usage_limit_reached","code":"usage_limit_reached"}}"#;
                return write!(writer, "HTTP/1.1 429 Too Many Requests\r\nRetry-After: {seconds}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{text}", text.len());
            }
            if let Some((status, error)) = scripted_error(&body) {
                return write!(writer, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{error}", error.len());
            }
            if provider_fails(&body, flaky) || (broken.load(Ordering::SeqCst) && answers_a_tool_result(&body)) {
                if last_user_text(&body).contains("HANGUP:") {
                    return Ok(());
                }
                let text = r#"{"error":{"message":"scripted overload, please try again","type":"server_error"}}"#;
                return write!(writer, "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{text}", text.len());
            }
            stream_reply(&mut writer, &body)
        }
        ("POST", "/v1/responses") => stream_responses_picture(&mut writer),
        ("GET", local) if local.starts_with("/search") => json_reply(&mut writer, &search_results()),
        ("GET", "/page") => write!(writer, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{PAGE}", PAGE.len()),
        ("GET", "/v1/models") => json_reply(
            &mut writer,
            &json!({"object": "list", "data": [{"id": "lios-fixture", "object": "model"}]}),
        ),
        _ => writer
            .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"),
    }
}

/// The seconds this account says it needs, when it is at its limit; a request it still answers is counted.
fn at_its_limit(authorization: Option<&str>, limits: &Mutex<Vec<(String, usize, u64)>>) -> Option<u64> {
    let key = authorization?.strip_prefix("Bearer ")?;
    let mut limits = limits.lock().unwrap_or_else(|p| p.into_inner());
    let (_, more, seconds) = limits.iter_mut().find(|(k, ..)| k == key)?;
    if *more == 0 {
        return Some(*seconds);
    }
    *more -= 1;
    None
}

/// A page for the browser tool.
const PAGE: &str = "<!doctype html><title>Quarterly prices</title><body style='font:20px sans-serif;margin:40px;background:#f4f7fb'><h1>Quarterly prices</h1><p>Copper 9,812 per tonne. Zinc 2,730 per tonne.</p><button>Show more</button></body>";

/// What a search service (SearXNG) on this computer answers.
fn search_results() -> Value {
    json!({"query": "copper price", "number_of_results": 3, "results": [
        {"title": "Copper price today", "url": "https://example.com/metals/copper", "content": "Copper traded at 9,812 dollars per tonne on Friday, up 1.2 percent on the week.", "publishedDate": "2026-12-18T09:00:00"},
        {"title": "Why copper is rising", "url": "https://example.org/markets/why-copper", "content": "Lower stocks in three warehouses and a strike at one mine lifted the price."},
        {"title": "Metals: monthly figures", "url": "https://example.net/data/metals", "content": "Monthly averages for copper, zinc and nickel since 2015."}]})
}

/// `HTTPERR:<status>` in the newest user message: the chat's own requests are refused with that status and a body in the provider's shape (with
/// `STARTHELPER` the marker is the helper's, whose own request carries it). `NOSUMMARY` anywhere in the chat: the request for its summary is refused.
fn scripted_error(body: &Value) -> Option<(&'static str, String)> {
    let has_tools = body.get("tools").and_then(Value::as_array).is_some_and(|t| !t.is_empty());
    let error = |status: &'static str, message: &str, code: &str| Some((status, json!({"error": {"message": message, "type": code, "code": code}}).to_string()));
    if !has_tools {
        let summary = !asks_for_a_title(body) && body["messages"].to_string().contains("NOSUMMARY");
        return summary.then(|| error("400 Bad Request", "This request could not be processed.", "invalid_request_error")).flatten();
    }
    let text = last_user_text(body);
    if is_notice(&text) || text.contains("STARTHELPER:") {
        return None;
    }
    let (_, rest) = text.rsplit_once("HTTPERR:")?;
    match rest.get(..3)? {
        "401" => error("401 Unauthorized", "Incorrect API key provided. You can find your API key in your account settings.", "invalid_api_key"),
        "429" => error("429 Too Many Requests", "You exceeded your current quota, please check your plan and billing details.", "insufficient_quota"),
        _ => error("400 Bad Request", "Invalid 'messages[1].content': the request is too long for this model.", "invalid_request_error"),
    }
}

/// A picture of 48 by 30 points in four colours, small enough for a log.
pub const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAADAAAAAeCAIAAADlxgqWAAAAUUlEQVR42mP4+v3XoEIMow4addCog3CgD5v8CaJRB406iFIH2fQkEERD00FhM64RRKMOGnXQqINwOUjer4cgGnXQqINGHTTqoFEHjTpoEDsIAJqbjqamB8bmAAAAAElFTkSuQmCC";

/// An answer of a model that makes pictures (the Responses form: `image_generation_call`): a sentence, then the picture.
fn stream_responses_picture(writer: &mut TcpStream) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let words = "Here is the picture you asked for.";
    let message = |text: &str, status: &str| json!({"type": "message", "id": "msg_1", "role": "assistant", "status": status, "content": if text.is_empty() { json!([]) } else { json!([{"type": "output_text", "text": text, "annotations": []}]) }});
    let picture = json!({"type": "image_generation_call", "id": "ig_1", "status": "completed", "result": PICTURE});
    let usage = json!({"input_tokens": 900, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 60, "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 960});
    for event in [
        json!({"type": "response.created", "response": {"id": "resp_1", "status": "in_progress", "output": []}}),
        json!({"type": "response.output_item.added", "output_index": 0, "item": message("", "in_progress")}),
        json!({"type": "response.content_part.added", "item_id": "msg_1", "output_index": 0, "content_index": 0, "part": {"type": "output_text", "text": "", "annotations": []}}),
        json!({"type": "response.output_text.delta", "item_id": "msg_1", "output_index": 0, "content_index": 0, "delta": words}),
        json!({"type": "response.output_text.done", "item_id": "msg_1", "output_index": 0, "content_index": 0, "text": words}),
        json!({"type": "response.output_item.done", "output_index": 0, "item": message(words, "completed")}),
        json!({"type": "response.output_item.added", "output_index": 1, "item": {"type": "image_generation_call", "id": "ig_1", "status": "in_progress"}}),
        json!({"type": "response.output_item.done", "output_index": 1, "item": picture}),
        json!({"type": "response.completed", "response": {"id": "resp_1", "status": "completed", "output": [message(words, "completed"), picture], "usage": usage}}),
    ] {
        write!(writer, "event: {}\ndata: {event}\n\n", event["type"].as_str().unwrap_or_default())?;
        writer.flush()?;
        thread::sleep(Duration::from_millis(30));
    }
    Ok(())
}

/// The prompt tokens the scripted model reports: `USAGE:<n>` in the newest user message, else a small chat's.
fn prompt_tokens(text: &str) -> u64 {
    text.rsplit_once("USAGE:").and_then(|(_, rest)| rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()).unwrap_or(1200)
}

/// `FLAKY:<n>` in the newest user message: the first `n` requests of the provider answer 503 (the engine retries, then succeeds). `HANGUP:<n>`: the
/// first `n` are closed without an answer. `FAILMODEL:<id>`:
/// every request for that model answers 503, so a configured fallback model is the only one that works.
fn provider_fails(body: &Value, flaky: &std::sync::atomic::AtomicUsize) -> bool {
    let text = last_user_text(body);
    if let Some((_, rest)) = text.rsplit_once("FAILMODEL:") {
        let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
        if body.get("model").and_then(Value::as_str) == Some(id.as_str()) {
            return true;
        }
    }
    // Only the chat's own requests count: the engine's side requests (a title for the chat) carry no tools and must not use up the failures.
    let has_tools = body.get("tools").and_then(Value::as_array).is_some_and(|t| !t.is_empty());
    if let Some((_, rest)) = text.rsplit_once("FLAKY:").or_else(|| text.rsplit_once("HANGUP:")).filter(|_| has_tools) {
        let n: usize = rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(1);
        return flaky.fetch_add(1, Ordering::SeqCst) < n;
    }
    false
}

fn json_reply(writer: &mut TcpStream, value: &Value) -> io::Result<()> {
    let body = value.to_string();
    write!(
        writer,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
}

fn last_user_text(body: &Value) -> String {
    let Some(messages) = body.get("messages").and_then(Value::as_array) else {
        return String::new();
    };
    let Some(message) = messages
        .iter()
        .rev()
        .find(|message| message.get("role").and_then(Value::as_str) == Some("user"))
    else {
        return String::new();
    };
    match message.get("content") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

/// A person's plain sentence about a bond ("What is the price of a 10-year bond with a 5% coupon at a 5% yield?"):
/// the scripted model understands this one shape, so a window scenario can type like a person. Returns the tool call.
fn natural_bond_call(text: &str) -> Option<(String, Value)> {
    let lower = text.to_lowercase();
    if !lower.contains("bond") || !lower.contains("coupon") || !lower.contains("yield") {
        return None;
    }
    let number_before = |marker: &str| -> Option<f64> {
        let at = lower.find(marker)?;
        let head = lower[..at].trim_end_matches([' ', '-', '%']).trim_end();
        let start = head
            .rfind(|c: char| !(c.is_ascii_digit() || c == '.'))
            .map(|i| i + 1)
            .unwrap_or(0);
        head[start..].parse().ok()
    };
    let years = number_before("year")?;
    let coupon = number_before("coupon")?;
    let at_yield = lower.find("yield")?;
    let head = lower[..at_yield].trim_end_matches([' ', '%']).trim_end();
    let start = head
        .rfind(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|i| i + 1)
        .unwrap_or(0);
    let market: f64 = head[start..].parse().ok()?;
    Some((
        "mcp__finance_calc_bond_price".into(),
        json!({"faceValue": 100, "couponRatePct": coupon, "frequency": 1, "yearsToMaturity": years, "marketYieldPct": market}),
    ))
}

/// "Add a note: buy milk" becomes a call to the Notes Suite's change tool.
fn natural_note_call(text: &str) -> Option<(String, Value)> {
    let lower = text.to_lowercase();
    let at = lower.find("add a note:")?;
    let note = text[at + "add a note:".len()..].trim();
    (!note.is_empty()).then(|| ("mcp__notes_s_add_note".into(), json!({"text": note})))
}

/// "Check my notes key" becomes a call to the keyed Notes Suite's check tool (the key window scenario).
fn natural_key_call(text: &str) -> Option<(String, Value)> {
    text.to_lowercase().contains("check my notes key").then(|| ("mcp__notes_s_check_key".into(), json!({})))
}

/// What the scripted model says once the key check answered. It never repeats what the tool said.
fn natural_key_answer(body: &Value) -> Option<String> {
    let messages = body.get("messages")?.as_array()?;
    if messages.last()?.get("role")?.as_str()? != "tool" {
        return None;
    }
    messages
        .iter()
        .rev()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .map(content_text)
        .find(|text| natural_key_call(text).is_some())?;
    Some("I tried your Notes key. The Notes service did not accept it, so nothing was changed.".to_owned())
}

/// What the scripted model says once the Notes tool answered (or was refused).
fn natural_note_answer(body: &Value) -> Option<String> {
    let messages = body.get("messages")?.as_array()?;
    let last = messages.last()?;
    if last.get("role")?.as_str()? != "tool" {
        return None;
    }
    let user = messages
        .iter()
        .rev()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .map(content_text)
        .find(|text| natural_note_call(text).is_some())?;
    let (_, args) = natural_note_call(&user)?;
    let note = args["text"].as_str()?;
    let result = content_text(last);
    Some(if result.contains("Saved note") {
        format!("**I added your note: \"{note}\".** It is saved in Notes.")
    } else {
        "That change was not made, so your notes are unchanged.".to_owned()
    })
}

/// What the scripted model says once the bond tool has answered: the sentence first, a small table, a source line.
fn natural_bond_answer(body: &Value) -> Option<String> {
    let messages = body.get("messages")?.as_array()?;
    let last = messages.last()?;
    if last.get("role")?.as_str()? != "tool" {
        return None;
    }
    let user = messages
        .iter()
        .rev()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .map(content_text)
        .find(|text| natural_bond_call(text).is_some())?;
    let (_, args) = natural_bond_call(&user)?;
    let text = content_text(last);
    let result: Value = serde_json::from_str(text.lines().next()?).ok()?;
    let price = result.get("cleanPricePct")?.as_f64()?;
    let duration = result.get("modifiedDuration")?.as_f64()?;
    let years = args["yearsToMaturity"].as_f64()?;
    let coupon = args["couponRatePct"].as_f64()?;
    let market = args["marketYieldPct"].as_f64()?;
    let verdict = if (coupon - market).abs() < 1e-9 {
        "That is par: you pay what you will get back."
    } else if coupon > market {
        "It pays more than the market asks, so it sells above face value."
    } else {
        "It pays less than the market asks, so it sells below face value."
    };
    Some(format!(
        "**A {years}-year bond with a {coupon}% coupon at a {market}% yield is worth {price:.2} for every 100 of face value.** {verdict}\n\n\
         | Measure | Value |\n| --- | ---: |\n| Price | {price:.2} per 100 |\n| Sensitivity to rates (modified duration) | {duration:.2} years |\n\n\
         Worked out with LiOS Finance from the figures you gave. Nothing was looked up online.\n"
    ))
}

/// The text of one chat message, whether the content is a string or a list of parts.
fn content_text(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn last_role(body: &Value) -> Option<&str> {
    body.get("messages")?
        .as_array()?
        .last()?
        .get("role")?
        .as_str()
}

/// `TOOLCALL:write:<path>`, `TOOLCALL:writelong:<path>` (an 8 KB file), `TOOLCALL:bash:<command>` or `TOOLCALL:call:<tool name> <json arguments>` in the newest user
/// message makes the model call that tool once (`call` reaches any tool, for example an MCP tool).
fn scripted_tool_call(text: &str) -> Option<(String, Value)> {
    if is_notice(text) {
        return None;
    }
    let (_, rest) = text.rsplit_once("TOOLCALL:")?;
    let (kind, value) = rest.split_once(':')?;
    let value = value.lines().next()?.trim();
    match kind {
        "write" => Some((
            "write".into(),
            json!({"path": value, "content": "written by the scripted model\n"}),
        )),
        // A file of a real size (about 8 KB), longer than any text the window used to be given whole.
        "writelong" => {
            let content: String = (1..=160).map(|n| format!("{n}. The quarterly figure for region {n} is {}.\n", n * 37)).collect();
            Some(("write".into(), json!({"path": value, "content": content})))
        }
        "bash" => Some(("bash".into(), json!({"command": value}))),
        // `slowcall`: the same, written slowly (see `stream_tool_call`).
        "call" | "slowcall" => {
            let (name, arguments) = value.split_once(' ')?;
            Some((
                name.trim().to_owned(),
                serde_json::from_str(arguments.trim()).ok()?,
            ))
        }
        // Replaces the scripted write's text with "changed by the scripted model".
        "edit" => Some((
            "edit".into(),
            json!({"input": format!(
                "@@:open {value}\n@@:find\nwritten by the scripted model\n@@:rep\nchanged by the scripted model\n"
            )}),
        )),
        _ => None,
    }
}

/// `STEPS:[["<tool>", {<arguments>}], …]` in a user message makes the model take these steps one after another in one turn, whatever the engine says between them.
fn next_step(body: &Value) -> Option<(String, Value)> {
    let messages = body["messages"].as_array()?;
    let (at, steps) = messages.iter().enumerate().rev().find_map(|(i, m)| {
        let text = last_user_text(&json!({ "messages": [m] }));
        Some((i, serde_json::from_str::<Vec<(String, Value)>>(text.split_once("STEPS:")?.1.lines().next()?).ok()?))
    })?;
    steps.into_iter().nth(messages[at..].iter().filter(|m| m["role"] == "tool").count())
}

/// `REPEATBASH:<times>:<command>` in the newest user message makes the model run that command so many times, one after another.
fn repeated_command(body: &Value) -> Option<String> {
    let text = strip_reminders(&last_user_text(body));
    if text.contains("STARTHELPER:") {
        return None;
    }
    let (times, command) = text.split_once("REPEATBASH:")?.1.lines().next()?.split_once(':')?;
    let done = body["messages"].as_array()?.iter().rev().take_while(|m| m["role"] != "user").filter(|m| m["role"] == "tool").count();
    (done < times.parse().ok()?).then(|| command.trim().to_owned())
}

/// `STARTHELPER:<agent or ->|<name>|<what the helper is told>` (several helpers: join with `;;`) in the newest user message makes the
/// model start helpers with the engine's `task` tool. What the helper is told can itself carry a marker (`TOOLCALL:...`, `SLOWREPLY`),
/// which the helper's own model request then acts on. Only a plain user message starts helpers; the engine's later notice of a result
/// does not.
fn scripted_helpers(text: &str) -> Option<(String, Value)> {
    let text = strip_reminders(text);
    if is_notice(&text) {
        return None;
    }
    let (_, rest) = text.split_once("STARTHELPER:")?;
    let mut tasks = Vec::new();
    for job in rest.lines().next()?.split(";;") {
        let mut parts = job.trim().splitn(3, '|');
        let (agent, name, task) = (parts.next()?.trim(), parts.next()?.trim(), parts.next()?.trim());
        let mut item = json!({"task": task, "solutionSpace": "the files in this folder", "name": name});
        if agent != "-" {
            item["agent"] = json!(agent);
        }
        tasks.push(item);
    }
    Some(("task".into(), json!({"context": "scripted", "tasks": tasks})))
}

/// The engine's own notice that a helper finished is a user-role message that quotes what the helper was told; it must not start anything.
fn is_notice(text: &str) -> bool {
    text.contains("<task-result") || text.contains("<system-notice>") || text.contains("<task-notification")
}

/// The person's words without the engine's `<system-reminder>` blocks (a short message must not echo them back).
fn strip_reminders(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("<system-reminder>") {
        out.push_str(&rest[..start]);
        match rest[start..].find("</system-reminder>") {
            Some(end) => rest = &rest[start + end + "</system-reminder>".len()..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

/// Reasoning that leaks on purpose (a path, a key, a bearer token, the product's name and an internal tool name), for the
/// whole-window scan. `THINKLEAK` in the prompt streams it in 5-character pieces, so every secret is split mid-token.
pub const LEAKY_REASONING: &str = "I should open /Users/quinn/Documents/private/plan.txt and use sk-live-abcdef1234567890 with Bearer abcdef123456 for omp inside LiOS-Surf, through mcp__finance_calc_bond_price, then answer calmly. ";

/// `LEAKYSTEP` makes the model run a command that names a path, a key and a link (the words a person must never read);
/// `LEAKYREAD` reads `leaky.txt` in the workspace (its lines carry the same kinds of secret); `SLOWSTEP` runs a command that takes
/// about 8 seconds, so a running step can be looked at. The person's own message stays free of the secrets.
fn leaky_call(text: &str) -> Option<(String, Value)> {
    if text.contains("SLOWSTEP") {
        Some(("bash".into(), json!({"command": "sleep 8"})))
    } else if text.contains("LEAKYSTEP") {
        Some(("bash".into(), json!({"command": "cat /Users/quinn/private/plan.txt | grep -i sk-live-abcdef1234567890 > /tmp/found.txt && curl -H 'Authorization: Bearer abcdef123456' https://example.com/api/secret?token=zzz"})))
    } else if text.contains("LEAKYREAD") {
        Some(("read".into(), json!({"path": "leaky.txt"})))
    } else {
        None
    }
}

/// Real models give every call its own id; so does the fixture.
fn next_call_id() -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    format!("call_{}", N.fetch_add(1, std::sync::atomic::Ordering::SeqCst))
}

/// The arguments of a call cut into a few pieces, the way a real model writes them (the engine shows the call as it grows).
fn pieces(text: &str) -> Vec<String> {
    let size = (text.chars().count() / 6).max(12);
    let chars: Vec<char> = text.chars().collect();
    chars.chunks(size).map(|c| c.iter().collect()).collect()
}

fn stream_tool_call(writer: &mut TcpStream, name: &str, arguments: &Value, slowly: bool) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let chunk = |delta: Value, finish: Value| {
        json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})
    };
    let first = json!({"role": "assistant", "tool_calls": [{"index": 0, "id": next_call_id(), "type": "function",
        "function": {"name": name, "arguments": ""}}]});
    let mut deltas = vec![(first, Value::Null)];
    for piece in if slowly { arguments.to_string().chars().collect::<Vec<_>>().chunks(20).map(|c| c.iter().collect()).collect() } else { pieces(&arguments.to_string()) } {
        deltas.push((json!({"tool_calls": [{"index": 0, "function": {"arguments": piece}}]}), Value::Null));
    }
    deltas.push((json!({}), json!("tool_calls")));
    for (delta, finish) in deltas {
        let pause = finish.is_null();
        write!(writer, "data: {}\n\n", chunk(delta, finish))?;
        writer.flush()?;
        if pause {
            std::thread::sleep(std::time::Duration::from_millis(if slowly { 200 } else { 30 }));
        }
    }
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

/// Several tool calls in one assistant message.
fn stream_tool_calls(writer: &mut TcpStream, calls: &[(String, Value)]) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let chunk = |delta: Value, finish: Value| {
        json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})
    };
    for (i, (name, arguments)) in calls.iter().enumerate() {
        let first = json!({"role": "assistant", "tool_calls": [{"index": i, "id": next_call_id(), "type": "function",
            "function": {"name": name, "arguments": ""}}]});
        let args = json!({"tool_calls": [{"index": i, "function": {"arguments": arguments.to_string()}}]});
        write!(writer, "data: {}\n\n", chunk(first, Value::Null))?;
        write!(writer, "data: {}\n\n", chunk(args, Value::Null))?;
    }
    write!(writer, "data: {}\n\n", chunk(json!({}), json!("tool_calls")))?;
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

/// `TWOCALLS:<tool name> <json>;;<json>` makes the model call one tool twice in the same turn.
fn scripted_two_calls(text: &str) -> Option<Vec<(String, Value)>> {
    let (_, rest) = text.rsplit_once("TWOCALLS:")?;
    let (name, args) = rest.split_once(' ')?;
    let calls: Vec<(String, Value)> = args
        .split(";;")
        .filter_map(|a| serde_json::from_str::<Value>(a.trim()).ok())
        .map(|v| (name.to_owned(), v))
        .collect();
    (calls.len() > 1).then_some(calls)
}

/// `BLOCKORDER` makes the model say something and then read a file; once that answered it says something, thinks, and gives its answer: every kind
/// of block in one turn, words before and between them.
fn stream_block_order(writer: &mut TcpStream, after_tool: bool) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let deltas = if after_tool {
        vec![json!({"role": "assistant", "content": "The file has three lines. "}), json!({"reasoning_content": "Which of them matters most? "}), json!({"content": "The second line is the one you want."})]
    } else {
        vec![json!({"role": "assistant", "content": "I will look at the file first. "}), json!({"tool_calls": [{"index": 0, "id": next_call_id(), "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"notes.txt\"}"}}]})]
    };
    let finish = json!(if after_tool { "stop" } else { "tool_calls" });
    for (delta, finish) in deltas.into_iter().map(|d| (d, Value::Null)).chain([(json!({}), finish)]) {
        let chunk = json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]});
        write!(writer, "data: {chunk}\n\n")?;
        writer.flush()?;
        thread::sleep(Duration::from_millis(30));
    }
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

/// The engine's request for a chat's name: no tools, and told to answer with a title.
pub fn asks_for_a_title(body: &Value) -> bool {
    body.get("tools").and_then(Value::as_array).is_none_or(Vec::is_empty) && body["messages"].to_string().contains("<title>")
}

/// The name the scripted model gives a chat.
pub const CHAT_NAME: &str = "Bond prices and rates";

fn stream_title(writer: &mut TcpStream) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let chunk = |delta: Value, finish: Value| json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]});
    write!(writer, "data: {}\n\n", chunk(json!({"role": "assistant", "content": format!("<title>{CHAT_NAME}</title>")}), Value::Null))?;
    write!(writer, "data: {}\n\n", chunk(json!({}), json!("stop")))?;
    write!(writer, "data: {}\n\n", json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture", "choices": [], "usage": {"prompt_tokens": 500, "completion_tokens": 9, "total_tokens": 509}}))?;
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

/// `NEXT:<tool>:<reason>;` in the person's words: what the model does when the engine insists on a next step in the same turn, for a change it only
/// prepared (`resolve`, `reject`) or an exploration it has to come back from (`rewind`).
fn scripted_next_step(body: &Value) -> Option<(String, Value)> {
    let asked = last_user_text(body);
    if last_role(body) == Some("tool") || !(asked.contains("PREVIEW") || asked.contains("Exploration checkpoint active")) {
        return None;
    }
    let messages = body["messages"].as_array()?;
    let text = messages.iter().rev().filter(|m| m["role"] == "user").map(content_text).find(|t| t.contains("NEXT:"))?;
    let (name, reason) = text.rsplit_once("NEXT:")?.1.split_once(';')?.0.split_once(':')?;
    let key = if name == "rewind" { "report" } else { "reason" };
    Some((name.to_owned(), json!({key: reason.trim()})))
}

fn stream_reply(writer: &mut TcpStream, body: &Value) -> io::Result<()> {
    if let Some((name, arguments)) = scripted_next_step(body) {
        return stream_tool_call(writer, &name, &arguments, false);
    }
    if asks_for_a_title(body) {
        return stream_title(writer);
    }
    if last_user_text(body).contains("BLOCKORDER") && matches!(last_role(body), Some("user" | "tool")) {
        return stream_block_order(writer, last_role(body) == Some("tool"));
    }
    if let Some((name, arguments)) = next_step(body) {
        return stream_tool_call(writer, &name, &arguments, false);
    }
    if let Some(command) = repeated_command(body) {
        return stream_tool_call(writer, "bash", &json!({"command": command}), false);
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = scripted_helpers(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    if last_role(body) == Some("user")
        && let Some(calls) = scripted_two_calls(&last_user_text(body))
    {
        return stream_tool_calls(writer, &calls);
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = scripted_tool_call(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = leaky_call(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = natural_bond_call(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = natural_note_call(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    if last_role(body) == Some("user")
        && let Some((name, arguments)) = natural_key_call(&last_user_text(body))
    {
        return stream_tool_call(writer, &name, &arguments, last_user_text(body).contains("TOOLCALL:slowcall:"));
    }
    let natural = natural_bond_answer(body).or_else(|| natural_note_answer(body)).or_else(|| natural_key_answer(body));
    // The engine may prepend context to the user turn, so echo the end of it, where the person's words are.
    let text = last_user_text(body);
    let tail: Vec<char> = strip_reminders(&text).trim().chars().rev().take(120).collect();
    let prompt: String = tail.into_iter().rev().collect();
    let slow = text.contains("SLOWREPLY");
    let large = text.rsplit_once("BIGREPLY:").and_then(|(_, rest)| {
        // `BIGREPLY:<bytes>` or `BIGREPLY:<bytes>:<bytes a piece>`.
        let mut numbers = rest.split(|c: char| !(c.is_ascii_digit() || c == ':')).next()?.split(':').map(str::parse::<usize>);
        Some((numbers.next()?.ok()?, numbers.next().and_then(Result::ok).unwrap_or(32 * 1024)))
    });
    if let Some((bytes, piece)) = large {
        return stream_large(writer, bytes, piece);
    }
    let reply = if let Some(answer) = natural {
        answer
    } else if text.contains("## Goal") {
        // `/handoff` shows the form its note must have.
        "## Goal\nThe note of the scripted model: the letter is due on Friday.\n\n## Next Steps\nSend it.".to_owned()
    } else if slow {
        "word ".repeat(400)
    } else {
        format!("Synthetic reply. You said: {prompt}")
    };
    let pause = Duration::from_millis(if slow { 40 } else { 15 });
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let chunk = |delta: Value, finish: Value| {
        json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture",
			"choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})
    };
    // `THINK` in the prompt makes the model reason aloud first (OpenAI-style `reasoning_content`); `THINKLEAK` reasons with secrets in
    // it, in 5-character pieces.
    let leak = text.contains("THINKLEAK");
    if text.contains("THINK") {
        let reasoning = if leak { LEAKY_REASONING } else { "Let me consider what is being asked. " };
        let pieces: Vec<String> = if leak {
            reasoning.chars().collect::<Vec<_>>().chunks(5).map(|c| c.iter().collect()).collect()
        } else {
            reasoning.split_inclusive(' ').map(str::to_owned).collect()
        };
        for (index, word) in pieces.iter().enumerate() {
            let delta = if index == 0 {
                json!({"role": "assistant", "reasoning_content": word})
            } else {
                json!({"reasoning_content": word})
            };
            write!(writer, "data: {}\n\n", chunk(delta, Value::Null))?;
            writer.flush()?;
            thread::sleep(if leak { Duration::from_millis(120) } else { pause });
        }
    }
    let words: Vec<&str> = reply.split_inclusive(' ').collect();
    for (index, word) in words.iter().enumerate() {
        let delta = if index == 0 && !text.contains("THINK") {
            json!({"role": "assistant", "content": word})
        } else {
            json!({"content": word})
        };
        write!(writer, "data: {}\n\n", chunk(delta, Value::Null))?;
        writer.flush()?;
        thread::sleep(pause);
    }
    write!(writer, "data: {}\n\n", chunk(json!({}), json!("stop")))?;
    // Token use, as an OpenAI endpoint reports it when asked for usage.
    let usage = json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture",
        "choices": [], "usage": {"prompt_tokens": prompt_tokens(&text), "completion_tokens": 34, "total_tokens": prompt_tokens(&text) + 34}});
    write!(writer, "data: {usage}\n\n")?;
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

/// The reply a prompt containing `BIGREPLY:<n>` produces: `n` bytes of numbered lines of words (a long unbroken letters-and-digits run is hidden as a key in the window, so the filler is spaced), so any lost, repeated or
/// reordered span is detectable.
pub fn large_reply(bytes: usize) -> String {
    let mut text = String::with_capacity(bytes + 64);
    let mut line = 0usize;
    while text.len() < bytes {
        text.push_str(&format!(
            "{line:08} abcdefghijklmnopqrstuvwxyz 0123456789 ABCDEFGHIJKLMNOPQRS\n"
        ));
        line += 1;
    }
    text.truncate(bytes);
    text
}

fn stream_large(writer: &mut TcpStream, bytes: usize, piece: usize) -> io::Result<()> {
    writer.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
    let reply = large_reply(bytes);
    let chunk = |delta: Value, finish: Value| {
        json!({"id": "chatcmpl-fixture", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})
    };
    for (index, part) in reply.as_bytes().chunks(piece).enumerate() {
        let part = std::str::from_utf8(part).expect("ascii");
        let delta = if index == 0 {
            json!({"role": "assistant", "content": part})
        } else {
            json!({"content": part})
        };
        write!(writer, "data: {}\n\n", chunk(delta, Value::Null))?;
    }
    write!(writer, "data: {}\n\n", chunk(json!({}), json!("stop")))?;
    writer.write_all(b"data: [DONE]\n\n")?;
    writer.flush()
}

#[cfg(test)]
mod natural_tests {
    use super::*;

    #[test]
    fn a_plain_bond_sentence_becomes_the_finance_call() {
        let (name, args) = natural_bond_call("What is the price of a 10-year bond with a 5% coupon at a 6.5% yield?").unwrap();
        assert_eq!(name, "mcp__finance_calc_bond_price");
        assert_eq!(args["yearsToMaturity"], 10.0);
        assert_eq!(args["couponRatePct"], 5.0);
        assert_eq!(args["marketYieldPct"], 6.5);
        assert!(natural_bond_call("hello there").is_none());
    }

    #[test]
    fn the_leaky_triggers_call_the_tools_the_scenario_needs_and_a_plain_message_calls_nothing() {
        assert_eq!(leaky_call("LEAKYSTEP").unwrap().0, "bash");
        assert!(leaky_call("LEAKYSTEP").unwrap().1["command"].as_str().unwrap().contains("/Users/"));
        assert_eq!(leaky_call("please LEAKYREAD it").unwrap().1["path"], "leaky.txt");
        assert_eq!(leaky_call("SLOWSTEP").unwrap().1["command"], "sleep 8");
        assert!(leaky_call("hello").is_none());
        assert_eq!(strip_reminders("<system-reminder>Today: x</system-reminder>\nhi there").trim(), "hi there");
        // Split into 5-character pieces, the secrets are always cut somewhere.
        let pieces: Vec<String> = LEAKY_REASONING.chars().collect::<Vec<_>>().chunks(5).map(|c| c.iter().collect()).collect();
        for secret in ["/Users/quinn", "sk-live-abcdef1234567890", "Bearer abcdef123456", "mcp__finance_calc_bond_price"] {
            assert!(pieces.iter().all(|p| !p.contains(secret)), "{secret} is whole inside one piece");
        }
        assert_eq!(pieces.concat(), LEAKY_REASONING);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    /// On macOS a connection takes over its listener's non-blocking mode: a request a moment later than its connection was then dropped without an answer,
    /// which the engine took for a broken line and waited out in silence.
    #[test]
    fn a_request_that_comes_a_moment_after_its_connection_is_answered() {
        let provider = Provider::start().unwrap();
        let body = r#"{"model":"lios-fixture","stream":false,"messages":[{"role":"user","content":"hello"}]}"#;
        for pause in [0, 5, 50] {
            let mut line = TcpStream::connect(provider.addr).unwrap();
            thread::sleep(Duration::from_millis(pause));
            write!(line, "POST /v1/chat/completions HTTP/1.1\r\nhost: x\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len()).unwrap();
            thread::sleep(Duration::from_millis(pause));
            line.write_all(body.as_bytes()).unwrap();
            let mut answer = String::new();
            line.read_to_string(&mut answer).unwrap();
            assert!(answer.starts_with("HTTP/1.1 200"), "{pause} ms: {answer:?}");
        }
    }
}
