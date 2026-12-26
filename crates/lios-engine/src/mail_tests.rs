//! Against a made-up mail server on 127.0.0.1: what it is asked is kept, so that "reading changes nothing" and "what is sent is what was shown" are seen.

use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
};

use super::*;

const MAIL: &str = "From: Nora Berg <nora@harbour.example>\r\nTo: you@home.example\r\nCc: sam@home.example\r\nReply-To: desk@harbour.example\r\nSubject: =?utf-8?q?Figures_f=C3=BCr_Thursday?=\r\nDate: Mon, 1 Mar 2027 08:12:00 +0000\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Good morning <img src=\"http://tracker.example/x.png\">,</p><p>see <a href=\"http://bad.example/\">the table</a></p>\r\n";

type Log = Arc<Mutex<Vec<String>>>;

fn imap(mut stream: TcpStream, log: Log) {
    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
    write!(stream, "* OK made-up\r\n").unwrap();
    while let Some(Ok(line)) = lines.next() {
        log.lock().unwrap().push(line.clone());
        let (tag, rest) = line.split_once(' ').unwrap();
        let header = &MAIL[..MAIL.find("\r\n\r\n").unwrap() + 4];
        let upper = rest.to_uppercase();
        if upper.starts_with("LOGIN") && !rest.contains("sixteen letters") {
            write!(stream, "{tag} NO wrong password sixteen letters\r\n").unwrap();
            continue;
        }
        if upper.starts_with("EXAMINE") {
            write!(stream, "* 1 EXISTS\r\n* 0 RECENT\r\n").unwrap();
        } else if upper.starts_with("UID SEARCH") {
            write!(stream, "* SEARCH 7\r\n").unwrap();
        } else if upper.contains("RFC822.SIZE") {
            write!(stream, "* 1 FETCH (UID 7 RFC822.SIZE {})\r\n", MAIL.len()).unwrap();
        } else if upper.contains("BODY.PEEK[HEADER]") {
            write!(stream, "* 1 FETCH (UID 7 BODY[HEADER] {{{}}}\r\n{header})\r\n", header.len()).unwrap();
        } else if upper.contains("BODY.PEEK[]") {
            write!(stream, "* 1 FETCH (UID 7 BODY[] {{{}}}\r\n{MAIL})\r\n", MAIL.len()).unwrap();
        }
        write!(stream, "{tag} OK done\r\n").unwrap();
    }
}

fn smtp(stream: TcpStream, log: Log) {
    smtp_that(stream, log, |_| None);
}

/// Refuses the receiver called "nobody"; says nothing more and hangs up once a mail with "break here" has come in whole.
fn awkward(stream: TcpStream, log: Log) {
    smtp_that(stream, log, |line| {
        if line.contains("RCPT TO:<nobody@") { Some("550 no such person\r\n") } else { None }
    });
}

fn smtp_that(mut stream: TcpStream, log: Log, odd: fn(&str) -> Option<&'static str>) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    write!(stream, "220 made-up\r\n").unwrap();
    let (mut line, mut data, mut hang_up) = (String::new(), false, false);
    loop {
        line.clear();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        log.lock().unwrap().push(line.trim_end_matches(['\r', '\n']).to_owned());
        if data {
            hang_up |= line.contains("break here");
            if line == ".\r\n" {
                if hang_up {
                    return;
                }
                data = false;
                write!(stream, "250 taken\r\n").unwrap();
            }
            continue;
        }
        if let Some(answer) = odd(&line) {
            write!(stream, "{answer}").unwrap();
            continue;
        }
        let upper = line.to_uppercase();
        let answer = if upper.starts_with("EHLO") {
            "250-made-up\r\n250 AUTH PLAIN LOGIN\r\n"
        } else if upper.starts_with("AUTH") {
            "235 in\r\n"
        } else if upper.starts_with("DATA") {
            data = true;
            "354 go on\r\n"
        } else {
            "250 ok\r\n"
        };
        write!(stream, "{answer}").unwrap();
    }
}

fn serve(how: fn(TcpStream, Log), log: &Log) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let log = log.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = log.clone();
            std::thread::spawn(move || how(stream, log));
        }
    });
    Server { host: "127.0.0.1".into(), port, tls: false }
}

fn made_up() -> (Account, Log, Log) {
    let (in_log, out_log) = (Log::default(), Log::default());
    let account = Account { address: "you@home.example".into(), password: "sixteen letters".into(), imap: serve(imap, &in_log), smtp: serve(smtp, &out_log) };
    (account, in_log, out_log)
}

#[test]
fn reading_and_searching_change_nothing_and_give_plain_words() {
    let (account, asked, sent) = made_up();
    let listed = list(&account, "").unwrap();
    assert_eq!((listed[0].id.as_str(), listed[0].from.address.as_str(), listed[0].subject.as_str()), ("7", "nora@harbour.example", "Figures für Thursday"));
    assert_eq!(list(&account, "Thurs\"day\r\nDELETE").unwrap(), listed, "a searched word stays one word");
    let mail = read(&account, "7").unwrap();
    assert!(mail.text.contains("Good morning") && !mail.text.contains('<') && !mail.text.contains("tracker.example"), "{}", mail.text);
    assert_eq!((mail.cc[0].address.as_str(), mail.reply_to.unwrap().address.as_str()), ("sam@home.example", "desk@harbour.example"));
    let asked = asked.lock().unwrap().clone();
    for line in &asked {
        let word = line.split(' ').nth(1).unwrap_or_default().to_uppercase();
        let second = line.split(' ').nth(2).unwrap_or_default().to_uppercase();
        assert!(matches!(word.as_str(), "LOGIN" | "EXAMINE" | "FETCH" | "LOGOUT") || (word == "UID" && matches!(second.as_str(), "FETCH" | "SEARCH")), "{line}");
        assert!(!line.contains("BODY[") && !line.to_uppercase().contains("RFC822 "), "without marking it read: {line}");
    }
    assert!(sent.lock().unwrap().is_empty(), "nothing goes out by reading");
}

#[test]
fn what_is_sent_is_what_was_shown_and_nothing_else() {
    let (account, asked, sent) = made_up();
    let out = Outgoing { to: vec!["nora@harbour.example".into()], cc: vec!["sam@home.example".into()], bcc: vec!["boss@home.example".into()], subject: "Re: Figures für Thursday".into(), text: "Yes.\n\n.\nUntil then, £4.\n".into(), ..Outgoing::default() };
    send(&account, &out).unwrap();
    let lines = sent.lock().unwrap().clone();
    let receivers: Vec<&str> = lines.iter().filter(|l| l.to_uppercase().starts_with("RCPT TO:")).map(|l| l.split(['<', '>']).nth(1).unwrap()).collect();
    assert_eq!(receivers, ["nora@harbour.example", "sam@home.example", "boss@home.example"]);
    let from = lines.iter().position(|l| l == "DATA").unwrap() + 1;
    let data: String = lines[from..].iter().take_while(|l| *l != ".").map(|l| format!("{}\r\n", l.strip_prefix('.').unwrap_or(l))).collect();
    assert!(!data.contains("boss@home.example"), "a hidden copy stays hidden");
    let message = MessageParser::default().parse(data.as_bytes()).unwrap();
    assert_eq!(message.subject(), Some(out.subject.as_str()));
    assert_eq!(message.body_text(0).unwrap().replace("\r\n", "\n").trim_end(), out.text.trim_end());
    assert!(asked.lock().unwrap().is_empty(), "nothing is written to the mailbox");
    for wrong in [
        Outgoing { to: vec![], ..out.clone() },
        Outgoing { to: vec!["Nora <nora@harbour.example>".into()], ..out.clone() },
        Outgoing { to: vec!["a@b.example, c@d.example".into()], ..out.clone() },
        Outgoing { subject: "x\r\nBcc: thief@bad.example".into(), ..out.clone() },
        Outgoing { to: vec!["a@b.example".into(); 51], ..out.clone() },
    ] {
        assert!(send(&account, &wrong).is_err(), "{wrong:?}");
    }
    assert_eq!(sent.lock().unwrap().len(), lines.len(), "a refused mail reaches no server");
}

#[test]
fn a_wrong_password_is_never_said_back_and_no_server_without_encryption_is_spoken_to_elsewhere() {
    let (mut account, asked, _) = made_up();
    account.password = "wrong sixteen".into();
    let error = check(&account).unwrap_err();
    assert!(!error.contains("wrong sixteen"), "{error}");
    let (good, ..) = made_up();
    check(&good).unwrap();
    let elsewhere = Account { imap: Server { host: "mail.example".into(), port: 143, tls: false }, ..good };
    assert!(list(&elsewhere, "").unwrap_err().contains("encryption"));
    drop(asked);
}

#[test]
fn a_no_of_the_server_says_not_sent_and_a_broken_line_says_it_may_have_gone() {
    let (mut account, ..) = made_up();
    let log = Log::default();
    account.smtp = serve(awkward, &log);
    let out = |to: &str, text: &str| Outgoing { to: vec![to.into()], subject: "s".into(), text: text.into(), ..Outgoing::default() };
    let refused = send(&account, &out("nobody@harbour.example", "x")).unwrap_err();
    assert!(refused.starts_with("The mail was not sent"), "{refused}");
    let broken = send(&account, &out("nora@harbour.example", "break here")).unwrap_err();
    assert!(broken.starts_with("It may have gone out. Look in Sent before you send it again"), "{broken}");
}

#[test]
fn unseen_letters_are_refused_and_unusual_server_names_go_as_what_is_shown() {
    let base = Outgoing { to: vec!["a@b.example".into()], subject: "s".into(), text: "t".into(), ..Outgoing::default() };
    for wrong in [
        Outgoing { text: "pay \u{202E}00.1\u{202C}".into(), ..base.clone() },
        Outgoing { subject: "in\u{200B}voice".into(), ..base.clone() },
        Outgoing { text: "a\u{200D}b".into(), ..base.clone() },
        Outgoing { to: vec!["a@b\u{200B}.example".into()], ..base.clone() },
    ] {
        assert!(compose("you@home.example", &wrong).is_err(), "{wrong:?}");
    }
    // Scripts and emoji that are written with joiners go through.
    compose("you@home.example", &Outgoing { text: "\u{C95}\u{CCD}\u{200D}\u{CB7} \u{1F468}\u{200D}\u{1F469}".into(), ..base.clone() }).unwrap();
    let punycode = compose("you@home.example", &Outgoing { to: vec!["a@b\u{FC}cher.example".into()], ..base.clone() }).unwrap();
    assert_eq!(punycode.envelope().to()[0].to_string(), "a@xn--bcher-kva.example");
}

#[test]
fn an_answer_stays_in_the_thread_of_the_mail_it_answers() {
    let out = Outgoing { to: vec!["a@b.example".into()], subject: "Re: s".into(), text: "t".into(), in_reply_to: Some("<two@b.example>".into()), references: vec!["<one@b.example>".into(), "<bad\r\nBcc: x@y.example>".into()], ..Outgoing::default() };
    let sent = String::from_utf8(compose("you@home.example", &out).unwrap().formatted()).unwrap();
    let message = MessageParser::default().parse(sent.as_bytes()).unwrap();
    assert_eq!(message.in_reply_to().as_text(), Some("two@b.example"));
    assert_eq!(message.references().as_text_list().unwrap(), ["one@b.example", "two@b.example"]);
    assert!(!sent.contains("Bcc"), "{sent}");
}

/// Two folders: four mails came in, one of them was answered.
fn two_folders(mut stream: TcpStream, log: Log) {
    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
    write!(stream, "* OK made-up\r\n").unwrap();
    let mail = |id: &str, from: &str, to: &str, more: &str| format!("From: <{from}>\r\nTo: {to}\r\nSubject: {id}\r\nDate: Mon, 1 Mar 2027 08:00:00 +0000\r\nMessage-ID: <{id}@x>\r\n{more}\r\n");
    let came = [
        mail("asks", "nora@harbour.example", "You <you+work@home.example>", ""),
        mail("done", "ravi@harbour.example", "you@home.example", ""),
        mail("news", "letters@harbour.example", "you@home.example", "List-Unsubscribe: <mailto:x@y>\r\n"),
        mail("copy", "sam@harbour.example", "other@home.example", "Cc: you@home.example\r\n"),
    ];
    let went = [mail("answer", "you@home.example", "ravi@harbour.example", "In-Reply-To: <done@x>\r\n")];
    let mut sent = false;
    while let Some(Ok(line)) = lines.next() {
        log.lock().unwrap().push(line.clone());
        let (tag, rest) = line.split_once(' ').unwrap();
        let upper = rest.to_uppercase();
        let folder: &[String] = if sent { &went } else { &came };
        if upper.starts_with("EXAMINE") {
            sent = rest.contains("Gesendet");
            write!(stream, "* {} EXISTS\r\n* 0 RECENT\r\n", if sent { went.len() } else { came.len() }).unwrap();
        } else if upper.starts_with("LIST") {
            write!(stream, "* LIST (\\HasNoChildren) \"/\" \"INBOX\"\r\n* LIST (\\HasNoChildren \\Sent) \"/\" \"[Gmail]/Gesendet\"\r\n").unwrap();
        } else if upper.starts_with("UID SEARCH") {
            write!(stream, "* SEARCH {}\r\n", (1..=folder.len()).map(|i| i.to_string()).collect::<Vec<_>>().join(" ")).unwrap();
        } else if upper.starts_with("UID FETCH") {
            let section = &upper[upper.find("PEEK[").unwrap() + 5..upper.rfind(']').unwrap()];
            for (i, header) in folder.iter().enumerate() {
                write!(stream, "* {0} FETCH (UID {0} BODY[{section}] {{{1}}}\r\n{header})\r\n", i + 1, header.len()).unwrap();
            }
        }
        write!(stream, "{tag} OK done\r\n").unwrap();
    }
}

#[test]
fn only_a_mail_written_to_the_person_and_not_answered_waits() {
    let (mut account, ..) = made_up();
    let asked = Log::default();
    account.imap = serve(two_folders, &asked);
    let found = waiting(&account, 1_803_988_800).unwrap(); // 2 March 2027
    assert_eq!(found.iter().map(|w| (w.head.subject.as_str(), w.message_id.as_str())).collect::<Vec<_>>(), [("asks", "<asks@x>")]);
    let asked = asked.lock().unwrap().join("\n");
    assert!(asked.contains("SINCE 16-Feb-2027") && !asked.contains("SELECT") && !asked.contains("STORE"), "{asked}");
}

/// 100 mails came in and 300 went out, each with the headers Gmail usually puts on a mail (about 5 KB). Answers only the fields that are asked for,
/// and says how many bytes of headers it sent.
fn full_boxes(mut stream: TcpStream, log: Log) {
    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
    write!(stream, "* OK made-up\r\n").unwrap();
    let long = |name: &str, bytes: usize| format!("{name}: i=1; a=rsa-sha256; d=example.com;\r\n{}", "        b=Zm9yIGV4YW1wbGU0Ynl0ZXMgb2YgYSBzaWduYXR1cmUgdGhhdCBnb2VzIG9uIGFu\r\n".repeat(bytes / 76));
    let header = |i: usize| {
        let routes = "Received: from mail-ed1-f41.google.com (mail-ed1-f41.google.com. [192.0.2.41])\r\n        by mx.google.com with SMTPS id a640c23a62f3a for <you@home.example>\r\n".repeat(3);
        let signed: String = [("ARC-Seal", 700), ("ARC-Message-Signature", 900), ("ARC-Authentication-Results", 600), ("Authentication-Results", 600), ("DKIM-Signature", 700), ("X-Google-DKIM-Signature", 600)].iter().map(|(n, b)| long(n, *b)).collect();
        format!("Delivered-To: you@home.example\r\n{routes}{signed}From: Nora Berg <nora@harbour.example>\r\nTo: you@home.example\r\nSubject: Figures for Thursday, part {i}\r\nDate: Mon, 1 Mar 2027 08:00:00 +0000\r\nMessage-ID: <CAFz{i:08}@mail.gmail.com>\r\nIn-Reply-To: <CAFx{i:08}@mail.gmail.com>\r\nReferences: <CAFa{i:08}@mail.gmail.com> <CAFb{i:08}@mail.gmail.com>\r\n <CAFx{i:08}@mail.gmail.com>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"000000000000a1b2c3\"\r\n\r\n")
    };
    let mut count = 100;
    while let Some(Ok(line)) = lines.next() {
        let (tag, rest) = line.split_once(' ').unwrap();
        let upper = rest.to_uppercase();
        if upper.starts_with("EXAMINE") {
            count = if rest.contains("Sent") { 300 } else { 100 };
            write!(stream, "* {count} EXISTS\r\n* 0 RECENT\r\n").unwrap();
        } else if upper.starts_with("LIST") {
            write!(stream, "* LIST (\\Sent) \"/\" \"Sent\"\r\n").unwrap();
        } else if upper.starts_with("UID SEARCH") {
            write!(stream, "* SEARCH {}\r\n", (1..=count).map(|i| i.to_string()).collect::<Vec<_>>().join(" ")).unwrap();
        } else if upper.starts_with("UID FETCH") {
            let section = &upper[upper.find("PEEK[").unwrap() + 5..upper.rfind(']').unwrap()];
            let named: Option<Vec<&str>> = section.strip_prefix("HEADER.FIELDS (").map(|f| f.trim_end_matches(')').split(' ').collect());
            let mut sent = 0;
            for i in 1..=count {
                let mut block = header(i);
                if let Some(named) = &named {
                    let mut keep = false;
                    block = block.split_inclusive("\r\n").filter(|l| { if !l.starts_with(' ') { keep = *l == "\r\n" || l.split_once(':').is_some_and(|(n, _)| named.contains(&n.to_uppercase().as_str())); } keep }).collect();
                }
                sent += block.len();
                write!(stream, "* {i} FETCH (UID {i} BODY[{section}] {{{}}}\r\n{block})\r\n", block.len()).unwrap();
            }
            log.lock().unwrap().push(sent.to_string());
        }
        write!(stream, "{tag} OK done\r\n").unwrap();
    }
}

#[test]
fn one_look_at_full_mail_boxes_stays_under_half_a_megabyte() {
    let (mut account, ..) = made_up();
    let sent = Log::default();
    account.imap = serve(full_boxes, &sent);
    let found = waiting(&account, 1_803_988_800).unwrap();
    assert_eq!((found.len(), found[0].head.from.address.as_str()), (100, "nora@harbour.example"));
    let bytes: usize = sent.lock().unwrap().iter().map(|n| n.parse::<usize>().unwrap()).sum();
    println!("one look: {bytes} bytes of headers");
    assert!(bytes < 500_000, "one look: {bytes} bytes");
}
