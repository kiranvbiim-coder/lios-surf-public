//! Who worked out the numbers in an answer (rule R12). A figure in an answer is either the Finance Suite's, and then the answer carries
//! its source line, or it is the assistant's own arithmetic, and then the answer says so plainly. The host does this, not the prompt:
//! when a run ends, if the answer holds a finance-looking quantity and no Suite tool that provides a `finance.*` capability finished
//! without error in that run, the window gets [`NOT_BY_FINANCE`] as a footer line for the answer.
//!
//! The detector is deliberately small and deterministic: a sentence that holds a finance word (price, yield, enterprise value, DCF,
//! WACC...) and a quantity that is clearly a figure (a currency amount, a percentage, a decimal, a number with thousands commas, three or
//! more digits that are not a year, a figure with million/bn/x after it). A plain "step 1" or "10-year" is not one.

use std::collections::BTreeSet;

use serde_json::Value;

use crate::{audit::attribute, capabilities::family, modules::Module};

/// The family of capabilities that belongs to the Finance Suite.
const FINANCE_FAMILY: &str = "finance";

/// The footer line for an answer whose figures the Finance Suite did not work out.
pub const NOT_BY_FINANCE: &str = "Worked out by the assistant, not by the Finance Suite.";

/// An answer longer than this is not scanned past it (a run never needs more than its first pages to show a figure).
const MAX_TEXT: usize = 400_000;

/// Words that make a sentence a finance sentence. A word matches when it starts with one of these (`yields`, `bonds`).
const PREFIX_TERMS: &[&str] = &[
    "price", "yield", "coupon", "bond", "valuation", "valued", "worth", "discount", "wacc", "dcf", "npv", "irr", "ebitda", "ebit",
    "duration", "convexity", "equity value", "enterprise value", "terminal value", "present value", "cash flow", "cash-flow",
    "cost of capital", "cost of equity", "cost of debt", "market cap", "market value", "interest rate", "sharpe", "volatility",
    "value at risk", "expected shortfall", "p/e", "ev/", "intrinsic value", "fair value", "payback", "dividend", "capital gain",
];
/// Short words matched whole and in capitals only (`EV`, `VaR`).
const CAPITAL_TERMS: &[&str] = &["EV", "VaR", "FCF", "FCFF", "FCFE", "CAPM", "WACC", "DCF", "NPV", "IRR", "YTM"];

/// Whether `text` holds a sentence with a finance word and a finance-looking quantity.
pub fn looks_financial(text: &str) -> bool {
    looks_financial_beyond(text, &BTreeSet::new())
}

/// The numbers in `text`, written one way (`1,821.44` -> `1821.44`, `5%` -> `5`), so a figure can be compared with another mention of it.
pub fn figures(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut current = String::new();
    let chars: Vec<char> = text.chars().collect();
    for (i, c) in chars.iter().enumerate() {
        let joins = (*c == ',' || *c == '.') && !current.is_empty() && chars.get(i + 1).is_some_and(char::is_ascii_digit);
        if c.is_ascii_digit() {
            current.push(*c);
        } else if joins {
            if *c == '.' {
                current.push('.');
            }
        } else if !current.is_empty() {
            out.insert(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        out.insert(current);
    }
    out
}

/// Like [`looks_financial`], but a sentence whose figures were all already in the conversation (the person's own message, or what a
/// tool returned earlier) is a restatement, not a new calculation, and does not count.
pub fn looks_financial_beyond(text: &str, known: &BTreeSet<String>) -> bool {
    let text = if text.len() > MAX_TEXT { &text[..floor_boundary(text, MAX_TEXT)] } else { text };
    sentences(text).any(|s| {
        if !(has_finance_word(s) && has_quantity(s)) {
            return false;
        }
        let mine = figures(s);
        mine.is_empty() || !mine.iter().all(|f| known.contains(f))
    })
}

fn floor_boundary(text: &str, mut at: usize) -> usize {
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

/// Sentences and lines: a full stop, `!` or `?` ends one only when followed by a space or the end (so `1.5` stays whole).
fn sentences(text: &str) -> impl Iterator<Item = &str> {
    let bytes = text.as_bytes();
    let mut cuts = vec![0usize];
    for (i, b) in bytes.iter().enumerate() {
        let ends = match b {
            b'\n' | b';' => true,
            b'.' | b'!' | b'?' => bytes.get(i + 1).is_none_or(|n| n.is_ascii_whitespace()),
            _ => false,
        };
        if ends {
            cuts.push(i + 1);
        }
    }
    cuts.push(text.len());
    cuts.dedup();
    cuts.windows(2).map(move |w| &text[w[0]..w[1]]).collect::<Vec<_>>().into_iter()
}

fn has_finance_word(sentence: &str) -> bool {
    let lower = sentence.to_lowercase();
    let word_start = |hay: &str, term: &str| {
        hay.match_indices(term).any(|(at, _)| hay[..at].chars().next_back().is_none_or(|c| !c.is_alphanumeric()))
    };
    if PREFIX_TERMS.iter().any(|t| word_start(&lower, t)) {
        return true;
    }
    sentence
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| CAPITAL_TERMS.contains(&w))
}

const CURRENCY: &[char] = &['$', '€', '£', '₹', '¥'];
const MAGNITUDES: &[&str] = &["m", "mm", "bn", "b", "k", "x", "million", "billion", "thousand", "trillion", "crore", "lakh", "cr"];
const CODES: &[&str] = &["usd", "eur", "gbp", "inr", "jpy", "aud", "cad", "chf", "rs"];

/// Whether the sentence holds a number that is clearly a figure.
fn has_quantity(sentence: &str) -> bool {
    let chars: Vec<char> = sentence.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        let (mut digits, mut commas, mut dots) = (0, 0, 0);
        while i < chars.len() {
            let c = chars[i];
            if c.is_ascii_digit() {
                digits += 1;
            } else if c == ',' && chars.get(i + 1).is_some_and(char::is_ascii_digit) {
                commas += 1;
            } else if c == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit) {
                dots += 1;
            } else {
                break;
            }
            i += 1;
        }
        // A number inside a word or a code (`q3`, `abc123`, a version `1.2.3`) is not a figure.
        if start > 0 && (chars[start - 1].is_alphabetic() || chars[start - 1] == '_') || dots > 1 {
            continue;
        }
        let before: String = chars[..start].iter().rev().skip_while(|c| **c == ' ').take(5).collect::<Vec<_>>().into_iter().rev().collect::<String>().to_lowercase();
        let currency_before = before.chars().next_back().is_some_and(|c| CURRENCY.contains(&c))
            || CODES.iter().any(|code| before.strip_suffix(code).is_some_and(|rest| !rest.ends_with(char::is_alphabetic)));
        let after: String = chars[i..].iter().take(12).collect();
        let tail = after.trim_start_matches(' ');
        let percent = tail.starts_with('%') || tail.to_lowercase().starts_with("percent") || tail.to_lowercase().starts_with("per cent");
        let word: String = tail.chars().take_while(|c| c.is_alphabetic()).collect::<String>().to_lowercase();
        let magnitude = MAGNITUDES.contains(&word.as_str()) && (word != "x" || dots > 0 || digits >= 2);
        let value_is_year = digits == 4 && commas == 0 && dots == 0 && (1900..=2100).contains(&chars[start..i].iter().collect::<String>().parse::<u32>().unwrap_or(0));
        if currency_before || percent || magnitude || commas > 0 || (dots > 0 && digits >= 3) || (digits >= 3 && !value_is_year) {
            return true;
        }
    }
    false
}

/// Whether the tool named by the engine (`mcp__<suite>_<server>_<tool>`) belongs to a Suite that provides a `finance.*` capability.
pub fn is_finance_tool(tool_name: &str, modules: &[Module]) -> bool {
    let Some((suite_id, ..)) = attribute(tool_name, modules) else { return false };
    modules
        .iter()
        .find(|m| m.manifest.id == suite_id)
        .is_some_and(|m| m.manifest.provides.iter().any(|c| family(c) == FINANCE_FAMILY))
}

/// What one run (the person's message to the end of the answer) has shown so far.
#[derive(Debug, Default)]
pub struct RunWatch {
    text: String,
    finance_ok: bool,
    /// Figures already in this conversation (the person's messages and every tool result so far). Kept from run to run.
    known: BTreeSet<String>,
}

impl RunWatch {
    /// Takes one engine notification (as JSON). `is_finance` says whether a tool name is a Finance Suite tool; it is asked only when
    /// a tool call ends without an error.
    pub fn observe(&mut self, notification: &Value, is_finance: &dyn Fn(&str) -> bool) {
        match notification.get("type").and_then(Value::as_str) {
            Some("agent_start") => {
                let known = std::mem::take(&mut self.known);
                *self = Self { known, ..Self::default() };
            }
            Some("message_start" | "message_end") if notification.pointer("/message/role").and_then(Value::as_str) == Some("user") => {
                self.known.extend(figures(&text_of(notification.pointer("/message/content"))));
            }
            Some("message_update") => {
                let update = notification.get("assistantMessageEvent");
                if update.and_then(|u| u.get("type")).and_then(Value::as_str) == Some("text_delta")
                    && let Some(delta) = update.and_then(|u| u.get("delta")).and_then(Value::as_str)
                    && self.text.len() < MAX_TEXT
                {
                    self.text.push_str(delta);
                }
            }
            Some("message_end") => self.text.push('\n'),
            Some("tool_execution_end") => {
                let failed = notification.get("isError").and_then(Value::as_bool).unwrap_or(false);
                if !failed
                    && let Some(name) = notification.get("toolName").and_then(Value::as_str)
                    && is_finance(name)
                {
                    // Only a Finance Suite's own results make a figure "already known": a shell step's output is the assistant's own arithmetic.
                    self.finance_ok = true;
                    self.known.extend(figures(&text_of(notification.pointer("/result/content"))));
                }
            }
            _ => {}
        }
    }

    /// The run ended: the footer its answer needs, if any. The watch starts over.
    pub fn finish(&mut self) -> Option<String> {
        let mut known = self.known.clone();
        let done = std::mem::take(self);
        let footer = (!done.finance_ok && looks_financial_beyond(&done.text, &known)).then(|| NOT_BY_FINANCE.to_owned());
        if done.finance_ok {
            known.extend(figures(&done.text)); // what a Suite-backed answer says may be quoted later without a footer
        }
        self.known = known;
        footer
    }
}

/// The text parts of an engine `content` value (a string, or a list of `{type:"text", text}` parts).
fn text_of(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// The footer an answer needs given its text and whether a Finance Suite tool finished without error in the same run.
pub fn footer_for(answer: &str, finance_tool_succeeded: bool) -> Option<String> {
    (!finance_tool_succeeded && looks_financial(answer)).then(|| NOT_BY_FINANCE.to_owned())
}

/// A saved conversation: sets `footer` on the last answer of each run that needs one. A run is what follows one message of the
/// person's; the Finance tools are the steps whose name `is_finance` accepts and that did not fail.
pub fn mark_history(entries: &mut [crate::HistoryEntry], is_finance: &dyn Fn(&str) -> bool) {
    let mut start = 0;
    let mut known: BTreeSet<String> = BTreeSet::new();
    while start < entries.len() {
        let end = entries[start + 1..].iter().position(|e| e.role == "user").map_or(entries.len(), |p| start + 1 + p);
        let run = &mut entries[start..end];
        let finance_ok = run.iter().any(|e| e.role == "tool" && !e.failed && is_finance(&e.text));
        let answers: String = run.iter().filter(|e| e.role == "assistant").map(|e| e.text.as_str()).collect::<Vec<_>>().join("\n");
        for e in run.iter().filter(|e| e.role == "user") {
            known.extend(figures(&e.text));
        }
        if !finance_ok
            && looks_financial_beyond(&answers, &known)
            && let Some(last) = run.iter_mut().rev().find(|e| e.role == "assistant")
        {
            last.footer = Some(NOT_BY_FINANCE.to_owned());
        }
        if finance_ok {
            known.extend(figures(&answers)); // a saved tool step holds only its name, so a Suite-backed answer stands for what the Suite said
        }
        start = end;
    }
}

/// [`mark_history`] with the Suites the host has now (a Suite that has since been removed no longer counts as Finance).
pub fn mark_history_for(entries: &mut [crate::HistoryEntry], permissions: &crate::Permissions) {
    let modules = permissions.governance().modules;
    mark_history(entries, &|name| is_finance_tool(name, &modules));
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The answer a real model gave (installed run, 20 Dec 2026) to a DCF question; it ran a shell command instead of the Finance Suite.
    const REAL_DCF_ANSWER: &str = "Using your assumptions, the estimated enterprise value is 1,821.44, in the same units as the starting free cash flow. This is a model output, not a market quote.";
    /// The answer a real model gave to the bond question.
    const REAL_BOND_ANSWER: &str = "For a standard bond with face value $100, annual 5% coupons, and a 5% yield, the price is $100—it trades at par.At a $100 face value, the bond’s price is $100 (at par), assuming annual 5% coupons and a 5% yield.";

    fn run(events: &[Value], finance: &[&str]) -> Option<String> {
        let mut watch = RunWatch::default();
        let is_finance = |name: &str| finance.contains(&name);
        for e in events {
            watch.observe(e, &is_finance);
        }
        watch.finish()
    }

    fn said(text: &str) -> Value {
        json!({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "delta": text}})
    }
    fn tool(name: &str, is_error: bool) -> Value {
        json!({"type": "tool_execution_end", "toolCallId": "c1", "toolName": name, "isError": is_error, "result": {"content": []}})
    }

    #[test]
    fn a_dcf_answer_with_numbers_and_no_finance_call_gets_the_footer() {
        let got = run(&[json!({"type": "agent_start"}), tool("bash", false), said(REAL_DCF_ANSWER), json!({"type": "agent_end"})], &["mcp__finance_calc_dcf_sensitivity"]);
        assert_eq!(got.as_deref(), Some(NOT_BY_FINANCE));
    }

    #[test]
    fn the_bond_answer_after_a_successful_bond_price_call_has_no_footer_and_without_it_has() {
        let finance = ["mcp__finance_calc_bond_price"];
        let with = run(&[json!({"type": "agent_start"}), tool("mcp__finance_calc_bond_price", false), said(REAL_BOND_ANSWER)], &finance);
        assert_eq!(with, None);
        let without = run(&[json!({"type": "agent_start"}), said(REAL_BOND_ANSWER)], &finance);
        assert_eq!(without.as_deref(), Some(NOT_BY_FINANCE));
    }

    #[test]
    fn a_finance_call_that_failed_does_not_count_and_a_run_starts_clean() {
        let finance = ["mcp__finance_calc_bond_price"];
        let failed = run(&[json!({"type": "agent_start"}), tool("mcp__finance_calc_bond_price", true), said(REAL_BOND_ANSWER)], &finance);
        assert_eq!(failed.as_deref(), Some(NOT_BY_FINANCE));
        // One watch over two runs: the first run's good call must not cover the second run's answer.
        let mut watch = RunWatch::default();
        let is_finance = |n: &str| finance.contains(&n);
        for e in [json!({"type": "agent_start"}), tool("mcp__finance_calc_bond_price", false), said(REAL_BOND_ANSWER)] {
            watch.observe(&e, &is_finance);
        }
        assert_eq!(watch.finish(), None);
        for e in [json!({"type": "agent_start"}), said(REAL_DCF_ANSWER)] {
            watch.observe(&e, &is_finance);
        }
        assert_eq!(watch.finish().as_deref(), Some(NOT_BY_FINANCE));
    }

    #[test]
    fn ordinary_answers_are_left_alone() {
        for text in [
            "Sure. Here are 3 steps: first open the file, then save it.",
            "The 10-year plan has 5 phases.",
            "In 2025 the bond market was busy, and prices moved a lot.",
            "A bond pays a coupon each year and returns its face value at the end.",
            "I read version 1.2.3 of the file. The price list is in the folder.",
            "The cash flow statement has 12 lines.",
        ] {
            assert!(!looks_financial(text), "{text}");
        }
    }

    #[test]
    fn finance_sentences_with_figures_are_found() {
        for text in [
            "The yield to maturity is 5.31%.",
            "Enterprise value: $1,821.44 million.",
            "The WACC comes to 8.4 percent",
            "NPV = -5.26",
            "The price is 104.33 per 100 of face value.",
            "At a 9% discount rate the DCF value is 1821",
            "EV of 12.5x EBITDA.",
            "Der Preis… the bond price is EUR 98",
        ] {
            assert!(looks_financial(text), "{text}");
        }
    }

    #[test]
    fn a_saved_chat_marks_only_the_runs_that_need_it() {
        use crate::HistoryEntry;
        let entry = |role: &str, text: &str, failed: bool| HistoryEntry { role: role.into(), text: text.into(), tool_id: None, failed, sources: Vec::new(), footer: None, took: None, view: None, images: vec![], from: None };
        let mut entries = vec![
            entry("user", "Bond?", false),
            entry("tool", "mcp__finance_calc_bond_price", false),
            entry("assistant", REAL_BOND_ANSWER, false),
            entry("user", "DCF?", false),
            entry("tool", "bash", false),
            entry("assistant", REAL_DCF_ANSWER, false),
            entry("user", "Thanks", false),
            entry("assistant", "You are welcome.", false),
        ];
        mark_history(&mut entries, &|n| n == "mcp__finance_calc_bond_price");
        let footers: Vec<bool> = entries.iter().map(|e| e.footer.is_some()).collect();
        assert_eq!(footers, [false, false, false, false, false, true, false, false]);
    }

    /// False-positive / false-negative table on realistic answers for the per-answer rule alone. Rows 4 and 5 are wrong for this rule by itself; the live
    /// and saved-chat paths remove them by ignoring figures already in the conversation (the next tests).
    #[test]
    fn realistic_answers_table() {
        // (label, answer, finance call succeeded this turn, footer expected today, is that the RIGHT answer for a person?)
        let rows: &[(&str, &str, bool, bool, bool)] = &[
            ("own arithmetic, no Suite call (the real DCF run)", "Using your assumptions, the estimated enterprise value is 1,821.44. The present value of terminal value is 1,002.61.", false, true, true),
            ("Suite call succeeded, answer quotes its figures", "The bond price is $100.00 per 100 of face value, at par.", true, false, true),
            ("Suite call FAILED, assistant answers with its own figures", "I could not use the Finance Suite, but the price is about $100 at a 5% yield.", false, true, true),
            ("answer only restates the user's own inputs", "You said free cash flow is 100 and growth is 5%, with a 9% discount rate. Shall I value it?", false, true, false),
            ("follow-up quoting a figure the Suite produced earlier in the chat", "So the enterprise value of 1,821.44 we found earlier is mostly terminal value.", false, true, false),
            ("explanation with no figures", "A discounted cash flow model values a company by discounting future cash flows.", false, false, true),
            ("general advice with a year and a version", "Since 2019 the 3.2 release changed how prices are shown in the app.", false, false, true),
        ];
        let mut wrong = 0;
        for (label, answer, ok, expect, right) in rows {
            let got = footer_for(answer, *ok).is_some();
            eprintln!("{:<66} footer={:<5} (pinned {:<5}) right_for_a_person={}", label, got, expect, right);
            assert_eq!(got, *expect, "behaviour changed: {label}");
            if got != (!*ok && *expect && *right) && !*right { wrong += 1; }
        }
        eprintln!("known wrong today: {wrong} rows (restating the user's own figures; quoting a Suite figure in a later turn)");
    }

    fn user(text: &str) -> Value {
        json!({"type": "message_end", "message": {"role": "user", "content": [{"type": "text", "text": text}]}})
    }
    fn tool_result(name: &str, text: &str) -> Value {
        json!({"type": "tool_execution_end", "toolName": name, "isError": false, "result": {"content": [{"type": "text", "text": text}]}})
    }

    #[test]
    fn an_answer_that_only_restates_the_persons_own_figures_gets_no_footer_but_a_new_figure_does() {
        let mut w = RunWatch::default();
        let none = |_: &str| false;
        w.observe(&json!({"type": "agent_start"}), &none);
        w.observe(&user("Free cash flow is 100, growth is 5%, the discount rate is 9%. Can you value it?"), &none);
        w.observe(&said("You said free cash flow is 100 and growth is 5%, with a 9% discount rate. Shall I value it?"), &none);
        assert_eq!(w.finish(), None, "a restatement is not a calculation");
        w.observe(&json!({"type": "agent_start"}), &none);
        w.observe(&user("Free cash flow is 100, growth is 5%, the discount rate is 9%."), &none);
        w.observe(&said("At a 9% discount rate the enterprise value is 1,821.44."), &none);
        assert!(w.finish().is_some(), "a figure nobody gave is new");
    }

    #[test]
    fn a_later_turn_quoting_a_figure_a_suite_produced_earlier_gets_no_footer_but_its_own_arithmetic_does() {
        let mut w = RunWatch::default();
        let finance = |n: &str| n == "mcp__finance_calc";
        w.observe(&json!({"type": "agent_start"}), &finance);
        w.observe(&tool_result("mcp__finance_calc", "{\"enterprise_value\": 1821.44}"), &finance);
        w.observe(&said("The enterprise value is 1,821.44."), &finance);
        assert_eq!(w.finish(), None, "this run used the Suite");
        w.observe(&json!({"type": "agent_start"}), &finance);
        w.observe(&said("So the enterprise value of 1,821.44 we found earlier is mostly terminal value."), &finance);
        assert_eq!(w.finish(), None, "quoting the Suite's own figure from an earlier turn is not new arithmetic");
        w.observe(&json!({"type": "agent_start"}), &finance);
        w.observe(&said("Cutting the discount rate to 8% would lift the enterprise value to 2,150.10."), &finance);
        assert!(w.finish().is_some(), "a new figure from the assistant's own sums");
    }

    #[test]
    fn a_saved_chat_applies_the_same_rule() {
        let entry = |role: &str, text: &str| crate::HistoryEntry { role: role.into(), text: text.into(), tool_id: None, failed: false, sources: vec![], footer: None, took: None, view: None, images: vec![], from: None };
        let mut chat = vec![
            entry("user", "Free cash flow is 100 and growth 5%, discount rate 9%."),
            entry("assistant", "You gave free cash flow of 100, growth 5% and a 9% discount rate."),
            entry("user", "Value it."),
            entry("tool", "mcp__finance_calc"),
            entry("assistant", "The enterprise value is 1,821.44."),
            entry("user", "And what share is terminal value?"),
            entry("assistant", "Of the enterprise value of 1,821.44, most is terminal value."),
        ];
        mark_history(&mut chat, &|n| n == "mcp__finance_calc");
        assert!(chat.iter().all(|e| e.footer.is_none()), "{chat:?}");
        // The assistant's own new sums in a later turn still get the footer.
        chat.push(entry("user", "And if the rate falls to 8%?"));
        chat.push(entry("assistant", "At 8% the enterprise value would be about 2,150.10."));
        mark_history(&mut chat, &|n| n == "mcp__finance_calc");
        assert!(chat.last().unwrap().footer.is_some(), "{chat:?}");
    }
}
