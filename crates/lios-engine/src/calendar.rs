//! The calendar by its private link (docs/L-CALENDAR-LINK.md): fetched only from a public `https` address, read with calcard (MIT OR Apache-2.0).
//! The link is a secret: it is in no error text here. Everything in an entry was written by others.

use std::{str::FromStr, sync::mpsc, time::Duration};

use calcard::{
    common::timezone::Tz,
    icalendar::{ICalendar, ICalendarComponent, ICalendarProperty, ICalendarValue},
};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::web;

const MOST_ENTRIES: usize = 5_000;
/// Repeats worked out in one reading, all series together. Where it is used up, the answer says that not everything was read.
const MOST_STEPS: usize = 1_000_000;
const READ_TIME: Duration = Duration::from_secs(15);
const DAY: i64 = 86_400;

/// What the page and the AI get (`src/mail/source.ts`, CalendarEvent).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub title: String,
    /// An instant (RFC 3339, UTC), or the day of an all-day entry; its `end` is the day after its last.
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub location: Option<String>,
    pub text: Option<String>,
    /// False: marked free. A tentative entry counts as busy.
    pub busy: bool,
    pub tentative: bool,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entries {
    pub events: Vec<Event>,
    /// Entries that could not be read, and entries over the limit: counted, never dropped in silence.
    pub skipped: usize,
    /// Zone names LiOS does not know; those entries stand at this computer's time.
    pub unknown_zones: Vec<String>,
    /// The repeats were too many to work out: entries are missing, and nobody can say which.
    pub cut: bool,
    /// The stretch that was read, in milliseconds. Outside it nothing is known, neither entries nor free time.
    pub known_from: i64,
    pub known_to: i64,
}

/// The address as it is fetched: `webcal` is `https`, and nothing else is taken.
pub fn link(typed: &str) -> Result<Url, String> {
    let typed = typed.trim();
    let typed = typed.strip_prefix("webcal://").map_or_else(|| typed.to_owned(), |rest| format!("https://{rest}"));
    match Url::parse(&typed) {
        Ok(url) if web::https(&url) => Ok(url),
        _ => Err("Paste the whole address of the calendar. It begins with https:// or webcal://.".into()),
    }
}

/// The file behind the link. An error names the server only, never the address.
pub fn fetch(address: &Url) -> Result<String, String> {
    let host = address.host_str().unwrap_or_default();
    let large = || format!("The calendar at {host} is larger than 5 MB or could not be read.");
    let bytes = web::get(address).map_err(|failed| match failed {
        web::Failed::Unreached => format!("The calendar at {host} could not be read."),
        web::Failed::Answered(status) => format!("{host} did not give the calendar (answer {status}). Is the address still valid?"),
        web::Failed::TooLarge => large(),
        web::Failed::PassedOn => "The address is passed on too often.".into(),
    })?;
    String::from_utf8(bytes).map_err(|_| large())
}

fn words(comp: &ICalendarComponent, property: &ICalendarProperty, most: usize) -> Option<String> {
    let text = comp.property(property)?.values.first()?.as_text()?.trim();
    (!text.is_empty()).then(|| text.chars().take(most).collect())
}

/// The entries that touch `from..to` (seconds). `zone`: this computer's, for times that name none. A file that breaks the reader, or takes too
/// long, fails here and nowhere else.
pub fn read(file: String, from: i64, to: i64, zone: &str) -> Result<Entries, String> {
    let zone = Tz::from_str(zone).unwrap_or(Tz::UTC);
    let (send, got) = mpsc::channel();
    std::thread::Builder::new()
        .name("lios-calendar".into())
        .spawn(move || send.send(entries(&file, from, to, zone)))
        .map_err(|_| "The calendar could not be read.".to_owned())?;
    got.recv_timeout(READ_TIME).map_err(|_| "The calendar file could not be read: it is broken, or too much for this computer.".to_owned())?
}

fn entries(file: &str, from: i64, to: i64, zone: Tz) -> Result<Entries, String> {
    let calendar = ICalendar::parse(file).map_err(|_| "What the address gave is not a calendar file.".to_owned())?;
    let expanded = calendar.expand_dates(zone, MOST_STEPS);
    let left_out: usize = calendar.components.iter().flat_map(|c| &c.entries).filter(|e| e.name == ICalendarProperty::Exdate).map(|e| e.values.len()).sum();
    let mut out = Entries { skipped: expanded.errors.len(), cut: expanded.events.len() + left_out >= MOST_STEPS, known_from: from * 1000, known_to: to * 1000, ..Entries::default() };
    // A zone the file describes itself (Outlook does) is known.
    let own: Vec<&str> = calendar.components.iter().filter(|c| c.component_type == calcard::icalendar::ICalendarComponentType::VTimezone).filter_map(|c| c.property(&ICalendarProperty::Tzid)?.values.first()?.as_text()).collect();
    for comp in &calendar.components {
        for entry in &comp.entries {
            if let Some(name) = entry.tz_id()
                && !own.contains(&name)
                && Tz::from_str(name).is_err()
                && out.unknown_zones.len() < 5
                && !out.unknown_zones.iter().any(|n| n == name)
            {
                out.unknown_zones.push(name.chars().take(60).collect());
            }
        }
    }
    for found in expanded.events {
        let Some(comp) = calendar.components.get(found.comp_id as usize) else { continue };
        if !matches!(comp.component_type, calcard::icalendar::ICalendarComponentType::VEvent) {
            continue;
        }
        let status = words(comp, &ICalendarProperty::Status, 20).unwrap_or_default().to_ascii_uppercase();
        if status == "CANCELLED" {
            continue;
        }
        let all_day = matches!(comp.property(&ICalendarProperty::Dtstart).and_then(|e| e.values.first()), Some(ICalendarValue::PartialDateTime(dt)) if !dt.has_time());
        let start = found.start;
        let end = match found.end {
            calcard::icalendar::dates::TimeOrDelta::Time(end) => end,
            calcard::icalendar::dates::TimeOrDelta::Delta(by) => start + by,
        };
        if end.timestamp() + if all_day { DAY } else { 0 } <= from || start.timestamp() - if all_day { DAY } else { 0 } >= to {
            continue;
        }
        if out.events.len() >= MOST_ENTRIES {
            out.skipped += 1;
            continue;
        }
        let day = |at: chrono::NaiveDate| at.format("%Y-%m-%d").to_string();
        let instant = |seconds: i64| chrono::DateTime::from_timestamp(seconds, 0).map(|t| t.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
        let (start_said, end_said) = if all_day {
            let first = start.naive_local().date();
            (day(first), day(end.naive_local().date().max(first.succ_opt().unwrap_or(first))))
        } else {
            match (instant(start.timestamp()), instant(end.timestamp())) {
                (Some(a), Some(b)) => (a, b),
                _ => {
                    out.skipped += 1;
                    continue;
                }
            }
        };
        let uid = words(comp, &ICalendarProperty::Uid, 120).unwrap_or_else(|| found.comp_id.to_string());
        out.events.push(Event {
            id: format!("{uid}@{start_said}"),
            title: words(comp, &ICalendarProperty::Summary, 200).unwrap_or_else(|| "(no title)".into()),
            start: start_said,
            end: end_said,
            all_day,
            location: words(comp, &ICalendarProperty::Location, 200),
            text: words(comp, &ICalendarProperty::Description, 2_000),
            busy: words(comp, &ICalendarProperty::Transp, 20).is_none_or(|t| !t.eq_ignore_ascii_case("TRANSPARENT")),
            tentative: status == "TENTATIVE",
        });
    }
    out.events.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::web::public;

    fn at(day: &str) -> i64 {
        chrono::NaiveDate::from_str(day).unwrap().and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp()
    }

    fn file(entries: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{entries}END:VCALENDAR\r\n")
    }

    #[test]
    fn repeats_with_a_moved_and_a_cancelled_one_summer_time_and_all_day() {
        let weekly = "BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Stand up\r\nDTSTART;TZID=Europe/Berlin:20260323T090000\r\nDTEND;TZID=Europe/Berlin:20260323T093000\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEXDATE;TZID=Europe/Berlin:20260406T090000\r\nEND:VEVENT\r\n\
            BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Stand up, later\r\nRECURRENCE-ID;TZID=Europe/Berlin:20260413T090000\r\nDTSTART;TZID=Europe/Berlin:20260413T110000\r\nDTEND;TZID=Europe/Berlin:20260413T113000\r\nEND:VEVENT\r\n\
            BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20260325\r\nDTEND;VALUE=DATE:20260327\r\nEND:VEVENT\r\n\
            BEGIN:VEVENT\r\nUID:i\r\nSUMMARY:Call\r\nDTSTART;TZID=Asia/Kolkata:20260401T100000\r\nDURATION:PT1H\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\n\
            BEGIN:VEVENT\r\nUID:x\r\nSUMMARY:Gone\r\nSTATUS:CANCELLED\r\nDTSTART:20260401T100000Z\r\nEND:VEVENT\r\n";
        let read = read(file(weekly), at("2026-03-01"), at("2026-05-01"), "Asia/Kolkata").unwrap();
        let seen: Vec<_> = read.events.iter().map(|e| (e.title.as_str(), e.start.as_str(), e.busy)).collect();
        assert_eq!(seen, [
            ("Stand up", "2026-03-23T08:00:00Z", true),
            ("Holiday", "2026-03-25", true),
            // Europe went to summer time between these two; India has none.
            ("Stand up", "2026-03-30T07:00:00Z", true),
            ("Call", "2026-04-01T04:30:00Z", false),
            ("Stand up, later", "2026-04-13T09:00:00Z", true),
        ]);
        assert_eq!(read.events[1].end, "2026-03-27");
    }

    #[test]
    fn an_endless_repeat_ends_and_a_wrong_file_says_so() {
        let endless = file("BEGIN:VEVENT\r\nUID:e\r\nDTSTART:19700101T000000Z\r\nRRULE:FREQ=SECONDLY\r\nEND:VEVENT\r\n");
        assert!(read(endless, at("2026-01-01"), at("2026-02-01"), "UTC").unwrap().events.len() <= MOST_ENTRIES);
        assert!(read("<html>sign in</html>".into(), 0, 1, "UTC").is_err());
    }

    #[test]
    fn many_old_endless_series_do_not_push_a_later_entry_out_in_silence() {
        let series: String = (0..60).map(|n| format!("BEGIN:VEVENT\r\nUID:s{n}\r\nSUMMARY:Daily\r\nDTSTART:19950101T{:02}0000Z\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\n", n % 24)).collect();
        let one = "BEGIN:VEVENT\r\nUID:last\r\nSUMMARY:Tomorrow\r\nDTSTART:20260402T100000Z\r\nDURATION:PT1H\r\nEND:VEVENT\r\n";
        let read = read(file(&format!("{series}{one}")), at("2026-04-01"), at("2026-04-05"), "UTC").unwrap();
        assert!(read.events.iter().any(|e| e.title == "Tomorrow"), "the single entry");
        let daily = read.events.iter().filter(|e| e.title == "Daily").count();
        assert!(daily == 60 * 4 || read.cut, "{daily} of 240, and nothing said");
    }

    #[test]
    fn a_zone_the_file_describes_is_known_and_right() {
        let outlook = "BEGIN:VTIMEZONE\r\nTZID:India Standard Time\r\nBEGIN:STANDARD\r\nDTSTART:16010101T000000\r\nTZOFFSETFROM:+0530\r\nTZOFFSETTO:+0530\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n\
            BEGIN:VEVENT\r\nUID:o\r\nSUMMARY:Review\r\nDTSTART;TZID=India Standard Time:20260401T100000\r\nDTEND;TZID=India Standard Time:20260401T110000\r\nEND:VEVENT\r\n";
        let read = read(file(outlook), at("2026-03-01"), at("2026-05-01"), "Europe/Berlin").unwrap();
        assert_eq!(read.unknown_zones, Vec::<String>::new());
        assert_eq!(read.events[0].start, "2026-04-01T04:30:00Z");
        assert_eq!((read.known_from, read.known_to), (at("2026-03-01") * 1000, at("2026-05-01") * 1000));
    }

    #[test]
    fn only_a_public_https_address_is_fetched() {
        assert_eq!(link("webcal://example.com/a.ics").unwrap().as_str(), "https://example.com/a.ics");
        for wrong in ["http://example.com/a.ics", "file:///etc/passwd", "https://me:pw@example.com/", "example.com"] {
            assert!(link(wrong).is_err(), "{wrong}");
        }
        for near in ["127.0.0.1", "10.0.0.8", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "2002:0a00::1"] {
            assert!(!public(near.parse().unwrap()), "{near}");
        }
        assert!(public("93.184.216.34".parse().unwrap()) && public("2606:4700::1111".parse().unwrap()));
    }
}
