//! The person's mail with an app password (docs/L-MAIL-SEND.md, way A). Reading only looks: the folder is opened read-only and a mail is fetched without
//! marking it read; no request that moves, marks or deletes exists here. Sending takes exactly the fields it is given, and only the window's own card calls
//! it (`src-tauri/src/mail.rs`): the AI has no way to send. Every word of a mail is text from outside.

use std::{
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    sync::Arc,
    time::Duration,
};

use lettre::{Message, SmtpTransport, Transport, message::header::ContentType, transport::smtp::authentication::Credentials, transport::smtp::client::{Tls, TlsParameters}};
use mail_parser::MessageParser;
use serde::{Deserialize, Serialize};

const PATIENCE: Duration = Duration::from_secs(30);
/// Newest mails listed at once.
const LIST: u32 = 30;
/// A larger mail is not fetched: the person opens it in their own mail program.
const LARGEST: u32 = 5 * 1024 * 1024;
/// So much of a mail's text is shown.
const TEXT: usize = 100_000;
const RECEIVERS: usize = 50;

/// A server of the account. Without TLS only on this computer itself: the made-up server of the tests.
#[derive(Debug, Clone)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub tls: bool,
}

pub struct Account {
    pub address: String,
    pub password: String,
    pub imap: Server,
    pub smtp: Server,
}

impl Account {
    /// Gmail's own servers; they serve Google's work accounts under their own names too.
    pub fn gmail(address: &str, password: &str) -> Account {
        let server = |host: &str, port| Server { host: host.into(), port, tls: true };
        Account { address: address.into(), password: password.into(), imap: server("imap.gmail.com", 993), smtp: server("smtp.gmail.com", 465) }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Person {
    pub name: String,
    pub address: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Head {
    pub id: String,
    pub from: Person,
    pub subject: String,
    /// ISO instant.
    pub date: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mail {
    #[serde(flatten)]
    pub head: Head,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub reply_to: Option<Person>,
    /// What an answer names so that it stays in this mail's thread: its own id, and those before it.
    pub message_id: Option<String>,
    pub references: Vec<String>,
    /// Plain text only: no picture or link in it is ever loaded.
    pub text: String,
}

/// What the card shows, and so what goes out.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Outgoing {
    pub to: Vec<String>,
    #[serde(default)]
    pub cc: Vec<String>,
    #[serde(default)]
    pub bcc: Vec<String>,
    pub subject: String,
    pub text: String,
    /// The mail this one answers, and its thread (`Mail::message_id`, `references`).
    #[serde(default, rename = "inReplyTo")]
    pub in_reply_to: Option<String>,
    #[serde(default)]
    pub references: Vec<String>,
}

/// A server's words about a failure, without the password in them.
fn said(account: &Account, what: &str, error: impl std::fmt::Display) -> String {
    let words = error.to_string().replace(&account.password, "[hidden]");
    format!("{what}: {}", crate::redact::redact(&words))
}

fn connect(server: &Server) -> std::io::Result<TcpStream> {
    if !server.tls && server.host != "127.0.0.1" {
        return Err(std::io::Error::other("a mail server without encryption is only allowed on this computer"));
    }
    let to = (server.host.as_str(), server.port).to_socket_addrs()?.next().ok_or_else(|| std::io::Error::other("no such server"))?;
    let stream = TcpStream::connect_timeout(&to, PATIENCE)?;
    stream.set_read_timeout(Some(PATIENCE))?;
    stream.set_write_timeout(Some(PATIENCE))?;
    Ok(stream)
}

trait Stream: Read + Write {}
impl<T: Read + Write> Stream for T {}
type Session = imap::Session<Box<dyn Stream>>;

/// Signed in, with the inbox open read-only; and how many mails it holds.
fn inbox(account: &Account) -> Result<(Session, u32), String> {
    let wrong = |e: &dyn std::fmt::Display| said(account, "The mail server could not be reached", e);
    let tcp = connect(&account.imap).map_err(|e| wrong(&e))?;
    let stream: Box<dyn Stream> = if account.imap.tls {
        let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .map_err(|e| wrong(&e))?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let name = rustls::pki_types::ServerName::try_from(account.imap.host.clone()).map_err(|e| wrong(&e))?;
        Box::new(rustls::StreamOwned::new(rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| wrong(&e))?, tcp))
    } else {
        Box::new(tcp)
    };
    let mut client = imap::Client::new(stream);
    client.read_greeting().map_err(|e| wrong(&e))?;
    let mut session = client.login(&account.address, &account.password).map_err(|(e, _)| said(account, "The mail server did not take the address and app password", e))?;
    let folder = session.examine("INBOX").map_err(|e| said(account, "The inbox could not be opened", e))?;
    Ok((session, folder.exists))
}

/// Whether the address and password are taken, by both servers.
pub fn check(account: &Account) -> Result<(), String> {
    let (mut session, _) = inbox(account)?;
    let _ = session.logout(); // ignored: it was only asked whether it lets us in
    match transport(account)?.test_connection() {
        Ok(true) => Ok(()),
        Ok(false) => Err("The server for sending did not answer.".into()),
        Err(e) => Err(said(account, "The server for sending did not take the address and app password", e)),
    }
}

fn person(address: Option<&mail_parser::Address>) -> Vec<Person> {
    address
        .map(|all| all.iter().map(|a| Person { name: a.name().unwrap_or_default().to_owned(), address: a.address().unwrap_or_default().to_owned() }).collect())
        .unwrap_or_default()
}

fn head(uid: u32, message: &mail_parser::Message) -> Head {
    Head {
        id: uid.to_string(),
        from: person(message.from()).into_iter().next().unwrap_or_default(),
        subject: message.subject().unwrap_or("(no subject)").to_owned(),
        date: message.date().map(|d| d.to_rfc3339()).unwrap_or_default(),
    }
}

/// The newest mails of the inbox, or those that hold these words.
pub fn list(account: &Account, words: &str) -> Result<Vec<Head>, String> {
    let (mut session, exists) = inbox(account)?;
    let failed = |e: imap::Error| said(account, "The mail could not be listed", e);
    let words: String = words.chars().filter(|c| !c.is_control() && !matches!(c, '"' | '\\')).take(200).collect();
    const HEADERS: &str = "(UID BODY.PEEK[HEADER])";
    let fetched = if !words.trim().is_empty() {
        let charset = if words.is_ascii() { "" } else { "CHARSET UTF-8 " };
        let mut found: Vec<u32> = session.uid_search(format!("{charset}TEXT \"{words}\"")).map_err(failed)?.into_iter().collect();
        found.sort_unstable();
        let newest: Vec<String> = found.iter().rev().take(LIST as usize).map(u32::to_string).collect();
        if newest.is_empty() { None } else { Some(session.uid_fetch(newest.join(","), HEADERS).map_err(failed)?) }
    } else if exists == 0 {
        None
    } else {
        Some(session.fetch(format!("{}:{exists}", exists.saturating_sub(LIST - 1).max(1)), HEADERS).map_err(failed)?)
    };
    let mut heads: Vec<(u32, Head)> = fetched
        .iter()
        .flat_map(|all| all.iter())
        .filter_map(|f| Some((f.uid?, head(f.uid?, &MessageParser::default().parse(f.header()?)?))))
        .collect();
    heads.sort_unstable_by_key(|(uid, _)| std::cmp::Reverse(*uid));
    let _ = session.logout(); // ignored: what was asked for is here
    Ok(heads.into_iter().map(|(_, head)| head).collect())
}

/// A mail of the inbox that the person has not answered.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    #[serde(flatten)]
    pub head: Head,
    pub message_id: String,
}

/// How far back a mail may lie, and how many of the newest are looked at.
const WAITING_DAYS: i64 = 14;
const WAITING_LOOKED: usize = 100;

/// The mails of the last 14 days that were written to the person (not by a list or a machine) and that no mail in Sent answers. An answer written as a new
/// mail names nothing, so its mail still stands here: all that can be said is "no answer from you yet". Nothing is marked read.
pub fn waiting(account: &Account, now: i64) -> Result<Vec<Waiting>, String> {
    let failed = |e: imap::Error| said(account, "Mail could not be looked at", e);
    let since = |days: i64| {
        let day = mail_parser::DateTime::from_timestamp(now - days * 86_400);
        format!("SINCE {}-{}-{}", day.day, ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][usize::from(day.month.clamp(1, 12)) - 1], day.year)
    };
    let (mut session, exists) = inbox(account)?;
    // Only the named header lines are asked for: whole headers of this many mails are some 2 MB.
    let newest = |session: &mut Session, days: i64, most: usize, fields: &str| -> Result<Vec<(u32, Vec<u8>)>, String> {
        let mut found: Vec<u32> = session.uid_search(since(days)).map_err(failed)?.into_iter().collect();
        found.sort_unstable();
        let asked: Vec<String> = found.iter().rev().take(most).map(u32::to_string).collect();
        if asked.is_empty() {
            return Ok(Vec::new());
        }
        let fetched = session.uid_fetch(asked.join(","), format!("(UID BODY.PEEK[HEADER.FIELDS ({fields})])")).map_err(failed)?;
        Ok(fetched.iter().filter_map(|f| Some((f.uid?, f.header()?.to_vec()))).collect())
    };
    let received = if exists == 0 { Vec::new() } else { newest(&mut session, WAITING_DAYS, WAITING_LOOKED, "FROM TO SUBJECT DATE MESSAGE-ID LIST-UNSUBSCRIBE AUTO-SUBMITTED PRECEDENCE")? };
    let boxes = session.list(Some(""), Some("*")).map_err(failed)?;
    let sent = boxes
        .iter()
        .find(|b| b.attributes().iter().any(|a| matches!(a, imap::types::NameAttribute::Custom(c) if c.eq_ignore_ascii_case("\\Sent"))))
        .map(|b| b.name().to_owned())
        .ok_or("Mail could not be looked at: the folder of sent mail was not found, so it cannot be told what you answered.")?;
    let folder = session.examine(&sent).map_err(failed)?;
    // Sent reaches further back than the inbox is looked at, so an answer to the oldest of them is seen.
    let answers = if folder.exists == 0 { Vec::new() } else { newest(&mut session, WAITING_DAYS + 7, 3 * WAITING_LOOKED, "IN-REPLY-TO REFERENCES")? };
    let _ = session.logout(); // ignored: what was asked for is here
    let ids = |value: &mail_parser::HeaderValue| value.as_text_list().map(|all| all.iter().map(|id| format!("<{id}>")).collect::<Vec<_>>()).unwrap_or_default();
    let answered: std::collections::HashSet<String> = answers
        .iter()
        .filter_map(|(_, header)| MessageParser::default().parse(header.as_slice()).map(|m| [ids(m.in_reply_to()), ids(m.references())].concat()))
        .flatten()
        .collect();
    // `name+word@` is the same box as `name@`.
    let mine = |address: &str| {
        let plain = |a: &str| a.to_lowercase().split_once('@').map(|(n, d)| format!("{}@{d}", n.split('+').next().unwrap_or(n)));
        plain(address) == plain(&account.address)
    };
    let mut out: Vec<(u32, Waiting)> = received
        .iter()
        .filter_map(|(uid, header)| {
            let message = MessageParser::default().parse(header.as_slice())?;
            let message_id = format!("<{}>", message.message_id()?);
            let head = head(*uid, &message);
            let raw = |name: &str| message.header_raw(name).map(|v| v.trim().to_lowercase());
            let machine = raw("List-Unsubscribe").is_some()
                || raw("Auto-Submitted").is_some_and(|v| v != "no")
                || raw("Precedence").is_some_and(|v| matches!(v.as_str(), "bulk" | "list" | "junk"))
                || ["no-reply", "noreply", "donotreply", "do-not-reply", "mailer-daemon"].iter().any(|n| head.from.address.to_lowercase().contains(n));
            let to_me = person(message.to()).iter().any(|p| mine(&p.address));
            (!machine && to_me && !mine(&head.from.address) && !answered.contains(&message_id)).then_some((*uid, Waiting { head, message_id }))
        })
        .collect();
    out.sort_unstable_by_key(|(uid, _)| std::cmp::Reverse(*uid));
    Ok(out.into_iter().map(|(_, w)| w).collect())
}

/// One mail, without marking it read.
pub fn read(account: &Account, id: &str) -> Result<Mail, String> {
    let uid: u32 = id.parse().map_err(|_| "That mail is not there.".to_owned())?;
    let (mut session, _) = inbox(account)?;
    let failed = |e: imap::Error| said(account, "The mail could not be read", e);
    let size = session.uid_fetch(uid.to_string(), "(UID RFC822.SIZE)").map_err(failed)?.iter().find_map(|f| f.size).ok_or("That mail is not there any more.")?;
    if size > LARGEST {
        return Err("This mail is very large. Open it in your own mail program.".into());
    }
    let fetched = session.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").map_err(failed)?;
    let raw = fetched.iter().find_map(|f| f.body()).ok_or("That mail is not there any more.")?;
    let message = MessageParser::default().parse(raw).ok_or("This mail cannot be read.")?;
    let text = message.body_text(0).unwrap_or_default();
    let ids = |value: &mail_parser::HeaderValue| value.as_text_list().map(|all| all.iter().map(|id| format!("<{id}>")).collect::<Vec<_>>()).unwrap_or_default();
    let mail = Mail {
        message_id: message.message_id().map(|id| format!("<{id}>")),
        references: ids(message.references()),
        head: head(uid, &message),
        to: person(message.to()),
        cc: person(message.cc()),
        reply_to: person(message.reply_to()).into_iter().next(),
        text: text.chars().take(TEXT).collect(),
    };
    let _ = session.logout(); // ignored: what was asked for is here
    Ok(mail)
}

fn transport(account: &Account) -> Result<SmtpTransport, String> {
    let server = &account.smtp;
    if !server.tls && server.host != "127.0.0.1" {
        return Err("A mail server without encryption is only allowed on this computer.".into());
    }
    let tls = if server.tls { Tls::Wrapper(TlsParameters::new(server.host.clone()).map_err(|e| said(account, "Encryption could not be set up", e))?) } else { Tls::None };
    Ok(SmtpTransport::builder_dangerous(&server.host).port(server.port).tls(tls).timeout(Some(PATIENCE)).credentials(Credentials::new(account.address.clone(), account.password.clone())).build())
}

/// The first letter in these words that no reader would see, or that turns the order of the letters around them. The joiners of scripts and of emoji
/// (U+200C, U+200D) stand between two letters that are not plain Latin, and are let through only there.
fn unseen(words: &str) -> Option<char> {
    let all: Vec<char> = words.chars().collect();
    let plain = |i: Option<&char>| i.is_none_or(char::is_ascii);
    all.iter().enumerate().find_map(|(i, &c)| {
        let hidden = match c {
            '\n' | '\r' | '\t' => false,
            '\u{200C}' | '\u{200D}' => plain(i.checked_sub(1).and_then(|p| all.get(p))) || plain(all.get(i + 1)),
            _ => c.is_control() || matches!(c, '\u{AD}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{180E}' | '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{2028}' | '\u{2029}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{3164}' | '\u{FEFF}' | '\u{FFA0}' | '\u{E0000}'..='\u{E007F}'),
        };
        hidden.then_some(c)
    })
}

/// An id of a mail as it stands in a header: `<…@…>`, nothing that could begin another header.
fn id_of_a_mail(id: &str) -> bool {
    id.len() < 500 && id.starts_with('<') && id.ends_with('>') && !id[1..id.len() - 1].chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '<' | '>'))
}

/// The mail as it will go: the same addresses, subject and text, or why not.
pub fn compose(from: &str, out: &Outgoing) -> Result<Message, String> {
    let address = |typed: &str| -> Result<lettre::message::Mailbox, String> {
        // A bare address only: a name or a comma would put something into the mail that the card did not show as a receiver.
        let wrong = || format!("\"{}\" is not one plain mail address.", typed.chars().take(80).collect::<String>());
        let (name, server) = typed.rsplit_once('@').ok_or_else(wrong)?;
        if unseen(typed).is_some() || typed.chars().any(char::is_whitespace) {
            return Err(wrong());
        }
        // A server's name with other letters goes as the `xn--` name the card shows beside it.
        let server = match url::Host::parse(server) {
            Ok(url::Host::Domain(ascii)) => ascii,
            _ => return Err(wrong()),
        };
        lettre::Address::new(name, server).map(|a| lettre::message::Mailbox::new(None, a)).map_err(|_| wrong())
    };
    let all = out.to.len() + out.cc.len() + out.bcc.len();
    if out.to.is_empty() {
        return Err("The mail has no receiver.".into());
    }
    if all > RECEIVERS {
        return Err(format!("A mail from here goes to at most {RECEIVERS} addresses."));
    }
    if out.subject.chars().any(char::is_control) {
        return Err("The subject must be one line.".into());
    }
    if let Some(c) = unseen(&out.subject).or_else(|| unseen(&out.text)) {
        return Err(format!("The mail holds a letter nobody can see, or one that turns the letters around (U+{:04X}). Take it out, then send.", c as u32));
    }
    let mut message = Message::builder().from(address(from)?).subject(out.subject.clone()).header(ContentType::TEXT_PLAIN);
    for to in &out.to {
        message = message.to(address(to)?);
    }
    for cc in &out.cc {
        message = message.cc(address(cc)?);
    }
    for bcc in &out.bcc {
        message = message.bcc(address(bcc)?);
    }
    if let Some(id) = out.in_reply_to.as_deref().filter(|id| id_of_a_mail(id)) {
        let thread: Vec<&str> = out.references.iter().map(String::as_str).filter(|r| id_of_a_mail(r) && *r != id).collect();
        let last = &thread[thread.len().saturating_sub(20)..];
        message = message.in_reply_to(id.to_owned()).references(last.iter().chain([&id]).copied().collect::<Vec<_>>().join(" "));
    }
    message.body(out.text.clone()).map_err(|e| format!("The mail could not be put together: {e}."))
}

pub fn send(account: &Account, out: &Outgoing) -> Result<(), String> {
    let message = compose(&account.address, out)?;
    let transport = transport(account)?;
    // Whether the server can be reached and lets us in is asked first: what fails here surely sent nothing.
    match transport.test_connection() {
        Ok(true) => {}
        Ok(false) => return Err("The mail was not sent: the server for sending did not answer.".into()),
        Err(e) => return Err(said(account, "The mail was not sent", e)),
    }
    transport.send(&message).map(drop).map_err(|e| {
        // A no of the server is a no. Anything else (the line broke, no answer in time) may have come after the whole mail had gone.
        if e.is_permanent() || e.is_transient() {
            said(account, "The mail was not sent", e)
        } else {
            said(account, "It may have gone out. Look in Sent before you send it again", e)
        }
    })
}

#[cfg(test)]
#[path = "mail_tests.rs"]
mod tests;
