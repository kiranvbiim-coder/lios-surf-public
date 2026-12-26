//! Company watch, a test version: daily closing prices and news headlines from Massive with the person's own key. The key stands in the computer's password store
//! and goes in a header to api.massive.com only: never in an address, a log, an error, a chat or a backup. What was read is kept in `watch.json` while the key
//! is there, and nothing of it is given to the AI. Titles of news are a stranger's words and are only ever shown as words.

use std::{
    io,
    path::PathBuf,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use lios_engine::{redact::redact, safe_file, web};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};
use url::Url;

const SERVICE: &str = "com.examplecompany.lios-surf";
const ACCOUNT: &str = "massive-key";
const HOST: &str = "https://api.massive.com";
const MOST_COMPANIES: usize = 8;
const MOST_NEWS: usize = 8;
/// The free plan of Massive: five requests a minute. Each refresh of a company takes two.
const A_MINUTE: usize = 5;
const YEAR: u64 = 366 * 86_400_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct News {
    title: String,
    source: String,
    /// As Massive writes it: "2024-06-24T18:33:53Z".
    at: String,
    url: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Company {
    ticker: String,
    /// When it was last read well, in milliseconds.
    read_at: Option<u64>,
    /// Day (milliseconds) and closing price, oldest first.
    bars: Vec<(u64, f64)>,
    news: Vec<News>,
    problem: Option<String>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    companies: Vec<Company>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    has_key: bool,
    companies: Vec<Company>,
}

static FILE: Mutex<()> = Mutex::new(());
static ASKED: Mutex<Vec<Instant>> = Mutex::new(Vec::new());

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| redact(&e.to_string()))
}
fn key() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(redact(&e.to_string())),
    }
}
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("watch.json"))
}
fn kept(app: &AppHandle) -> Result<Kept, String> {
    Ok(safe_file::read(&file(app)?).unwrap_or_default())
}
fn change(app: &AppHandle, by: impl FnOnce(&mut Kept)) -> Result<(), String> {
    let _held = FILE.lock().unwrap_or_else(PoisonError::into_inner);
    safe_file::change(&file(app)?, "Company watch", Kept::default, by).map_err(|e: io::Error| format!("Company watch could not be kept: {e}."))
}
fn state(app: &AppHandle) -> Result<State, String> {
    let companies = kept(app)?.companies;
    // Without a company nothing was ever read, and the password store is asked only when the page needs to know.
    Ok(State { has_key: key()?.is_some(), companies })
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn ticker(typed: &str) -> Result<String, String> {
    let t = typed.trim().to_ascii_uppercase();
    let fine = !t.is_empty() && t.len() <= 12 && t.starts_with(|c: char| c.is_ascii_alphabetic()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    if fine { Ok(t) } else { Err("A ticker is a few letters, like AAPL or BRK.B.".into()) }
}

/// Seconds to wait before `more` requests fit into the minute; they are counted when they fit.
fn room(asked: &mut Vec<Instant>, now: Instant, more: usize) -> Result<(), u64> {
    asked.retain(|at| now.duration_since(*at) < Duration::from_secs(60));
    if asked.len() + more > A_MINUTE {
        let free_at = asked[asked.len() + more - A_MINUTE - 1] + Duration::from_secs(60);
        return Err(free_at.duration_since(now).as_secs() + 1);
    }
    asked.extend(std::iter::repeat_n(now, more));
    Ok(())
}

fn bars(answer: &[u8]) -> Result<Vec<(u64, f64)>, String> {
    let value: Value = serde_json::from_slice(answer).map_err(|_| "Massive's answer could not be read.".to_owned())?;
    let results = value["results"].as_array().ok_or("Massive has no prices for this ticker.")?;
    let mut out: Vec<(u64, f64)> = results.iter().filter_map(|r| Some((r["t"].as_u64()?, r["c"].as_f64().filter(|c| *c > 0.0)?))).take(1000).collect();
    out.sort_by_key(|b| b.0);
    if out.is_empty() { Err("Massive has no prices for this ticker.".into()) } else { Ok(out) }
}

fn words(value: &Value, most: usize) -> String {
    value.as_str().unwrap_or_default().chars().filter(|c| !c.is_control()).take(most).collect()
}

fn news(answer: &[u8]) -> Result<Vec<News>, String> {
    let value: Value = serde_json::from_slice(answer).map_err(|_| "Massive's answer could not be read.".to_owned())?;
    let Some(results) = value["results"].as_array() else { return Ok(Vec::new()) };
    Ok(results
        .iter()
        .filter_map(|r| {
            // Only a page of the web opens from here.
            let url = Url::parse(r["article_url"].as_str()?).ok().filter(web::https)?;
            let title = words(&r["title"], 200);
            (!title.is_empty()).then(|| News { title, source: words(&r["publisher"]["name"], 60), at: words(&r["published_utc"], 25), url: url.into() })
        })
        .take(MOST_NEWS)
        .collect())
}

fn ask(path: &str, key: &str) -> Result<Vec<u8>, String> {
    let url = Url::parse(&format!("{HOST}{path}")).map_err(|_| "Massive could not be asked.".to_owned())?;
    web::get_keyed(&url, key).map_err(|failed| match failed {
        web::Failed::Answered(401 | 403) => "Massive refused the key, or your plan does not include this.".into(),
        web::Failed::Answered(429) => "Massive says too many requests. Wait a minute, then press again.".into(),
        web::Failed::Answered(status) => format!("Massive did not answer as expected (answer {status})."),
        web::Failed::TooLarge => "Massive's answer was too large or broke off.".into(),
        web::Failed::Unreached | web::Failed::PassedOn => "api.massive.com could not be reached.".into(),
    })
}

#[tauri::command]
pub async fn watch_state(app: AppHandle) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || state(&app)).await.map_err(|e| e.to_string())?
}

/// A key to keep, or none: then the key and everything read with it go.
#[tauri::command]
pub async fn watch_key(app: AppHandle, key: Option<String>) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        match key.as_deref().map(str::trim) {
            Some(k) if (10..=80).contains(&k.len()) && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') => entry()?.set_password(k).map_err(|e| redact(&e.to_string()))?,
            Some(_) => return Err("That does not look like a Massive key: copy the whole key, without spaces.".into()),
            None => {
                match entry()?.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(e) => return Err(redact(&e.to_string())),
                }
                change(&app, |kept| kept.companies.iter_mut().for_each(|c| *c = Company { ticker: std::mem::take(&mut c.ticker), ..Company::default() }))?;
            }
        }
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn watch_add(app: AppHandle, name: String) -> Result<State, String> {
    let name = ticker(&name)?;
    tauri::async_runtime::spawn_blocking(move || {
        if kept(&app)?.companies.len() >= MOST_COMPANIES {
            return Err(format!("At most {MOST_COMPANIES} companies can be watched."));
        }
        change(&app, |kept| {
            if !kept.companies.iter().any(|c| c.ticker == name) {
                kept.companies.push(Company { ticker: name, ..Company::default() });
            }
        })?;
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn watch_remove(app: AppHandle, name: String) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        change(&app, |kept| kept.companies.retain(|c| c.ticker != name))?;
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// One company, on the person's press or once a day after the close (the window says when). A failed read keeps what was there and says why.
#[tauri::command]
pub async fn watch_refresh(app: AppHandle, name: String) -> Result<State, String> {
    let name = ticker(&name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = key()?.ok_or("Save your Massive key first.")?;
        if !kept(&app)?.companies.iter().any(|c| c.ticker == name) {
            return Err("That company is not on the list.".into());
        }
        room(&mut ASKED.lock().unwrap_or_else(PoisonError::into_inner), Instant::now(), 2).map_err(|wait| format!("The free key allows 5 requests a minute: press again in {wait} seconds."))?;
        let at = now();
        let read = ask(&format!("/v2/aggs/ticker/{name}/range/1/day/{}/{at}?adjusted=true&sort=asc&limit=1000", at.saturating_sub(YEAR)), &key)
            .and_then(|a| bars(&a))
            .and_then(|b| Ok((b, ask(&format!("/v2/reference/news?ticker={name}&limit={MOST_NEWS}&order=desc&sort=published_utc"), &key).and_then(|a| news(&a))?)));
        change(&app, |kept| {
            let Some(company) = kept.companies.iter_mut().find(|c| c.ticker == name) else { return };
            match read {
                Ok((bars, news)) => (company.bars, company.news, company.read_at, company.problem) = (bars, news, Some(at), None),
                Err(why) => company.problem = Some(why),
            }
        })?;
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn five_requests_a_minute_are_let_through() {
        let (mut asked, start) = (Vec::new(), Instant::now());
        assert_eq!(room(&mut asked, start, 2), Ok(()));
        assert_eq!(room(&mut asked, start + Duration::from_secs(10), 2), Ok(()));
        assert_eq!(room(&mut asked, start + Duration::from_secs(20), 2), Err(41));
        assert_eq!(room(&mut asked, start + Duration::from_secs(61), 2), Ok(()));
    }

    #[test]
    fn prices_and_headlines_are_taken_from_massives_answer_and_nothing_else() {
        assert_eq!(bars(br#"{"results":[{"t":2000,"c":5.5},{"t":1000,"c":4},{"t":3000,"c":0},{"t":4000}]}"#).unwrap(), vec![(1000, 4.0), (2000, 5.5)]);
        assert!(bars(br#"{"status":"OK"}"#).is_err() && bars(b"<html>").is_err());
        let got = news(br#"{"results":[{"title":"A\u0007 title","article_url":"https://news.example/a","published_utc":"2024-06-24T18:33:53Z","publisher":{"name":"Paper"}},{"title":"x","article_url":"javascript:alert(1)"},{"title":"y","article_url":"http://news.example/b"}]}"#).unwrap();
        assert_eq!(got, vec![News { title: "A title".into(), source: "Paper".into(), at: "2024-06-24T18:33:53Z".into(), url: "https://news.example/a".into() }]);
        assert!(ticker(" brk.b ").unwrap() == "BRK.B" && ticker("../x").is_err() && ticker("a?b").is_err());
    }
}
