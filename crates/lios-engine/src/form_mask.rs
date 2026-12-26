//! The words in a question form the engine shows (its `ask` tool), masked like every other sentence the person reads.
//!
//! Only what is read is rewritten: text between tags and the `placeholder`, `title`, `alt`, `aria-label` and (for plain text boxes) `value`
//! attributes. Names and the `value` of a choice are what goes back to the engine and stay as they are. `<script>`, `<style>` and
//! comments are dropped, and so is anything that could load from the net or navigate (`<meta>`, `<iframe>`, links, `action`, `on...` handlers); of a
//! picture only its own bytes or a file on this computer stay as its address. A prefilled answer that was masked goes back as it was, unless edited. If the form cannot be read with confidence, the person gets a plain question in escaped, masked text.

use crate::{display_path::MaskContext, mask_stream::mask_text};

const READ_ATTRIBUTES: [&str; 4] = ["placeholder", "title", "alt", "aria-label"];
const TEXT_BOXES: [&str; 8] = ["", "text", "search", "email", "url", "tel", "number", "password"];

pub const FALLBACK_TITLE: &str = "The assistant has a question";

pub fn mask_form(html: &str, ctx: &MaskContext) -> String {
    rewrite(html, ctx, &mut Vec::new()).unwrap_or_else(|| fallback(html, ctx))
}

/// A prefilled answer the person sees masked.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Prefilled {
    name: String,
    shown: String,
    original: String,
}

pub(crate) fn prefilled(html: &str, ctx: &MaskContext) -> Vec<Prefilled> {
    let mut kept = Vec::new();
    rewrite(html, ctx, &mut kept).map(|_| kept).unwrap_or_default()
}

/// Puts the engine's own words back where the person left a masked prefilled answer as it was shown.
pub(crate) fn restore(data: &mut serde_json::Map<String, serde_json::Value>, kept: &[Prefilled]) {
    let same = |a: &str, b: &str| a.replace("\r\n", "\n").trim_start_matches('\n') == b.replace("\r\n", "\n").trim_start_matches('\n');
    for k in kept {
        if let Some(serde_json::Value::String(s)) = data.get_mut(&k.name) {
            if same(s, &k.shown) {
                *s = k.original.clone();
            }
        }
    }
}

/// The text an attribute or a text box stands for.
fn unescape(text: &str) -> String {
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&amp;", "&")
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

/// The form's visible words as escaped, masked text with one box to answer in.
fn fallback(html: &str, ctx: &MaskContext) -> String {
    let mut text = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                text.push(' ');
            }
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
    format!("<form><p><b>{FALLBACK_TITLE}</b></p><p>{}</p><label>Your answer <input type=\"text\" name=\"answer\"></label></form>", escape(&mask_text(&words, ctx)))
}

struct Attribute<'a> {
    name: String,
    /// The whole attribute, name and value, in the tag text.
    span: (usize, usize),
    value: Option<(usize, usize, &'a str)>,
}

fn attributes(tag: &str) -> Option<Vec<Attribute<'_>>> {
    let bytes = tag.as_bytes();
    let mut i = tag.find(|c: char| c.is_whitespace() || c == '/').unwrap_or(tag.len());
    let mut out = Vec::new();
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        let start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'/' {
            i += 1;
        }
        if start == i {
            break;
        }
        let name = tag[start..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let (from, to) = match bytes.get(i)? {
                q @ (b'"' | b'\'') => {
                    let from = i + 1;
                    let to = from + tag[from..].find(*q as char)?;
                    i = to + 1;
                    (from, to)
                }
                _ => {
                    let from = i;
                    while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                        i += 1;
                    }
                    (from, i)
                }
            };
            out.push(Attribute { name, span: (start, i), value: Some((from, to, &tag[from..to])) });
        } else {
            out.push(Attribute { name, span: (start, i), value: None });
        }
    }
    Some(out)
}

/// Tags a question form never needs and that could load or navigate to something.
const DROPPED_TAGS: [&str; 15] = ["meta", "link", "base", "iframe", "frame", "object", "embed", "audio", "video", "image", "use", "foreignobject", "animate", "set", "feimage"];
/// What stands in for the address of a picture on the net: it is named, not fetched.
const NOT_LOADED: &str = "https://not-loaded/";

fn picture_address(src: &str, ctx: &MaskContext) -> String {
    let src = unescape(src.trim());
    let lower = src.to_ascii_lowercase();
    if ["png", "jpeg", "gif", "webp"].iter().any(|kind| lower.strip_prefix("data:image/").and_then(|r| r.strip_prefix(kind)).is_some_and(|r| r.starts_with(';') || r.starts_with(','))) {
        return escape(&src);
    }
    let path = src.strip_prefix("file://").unwrap_or(&src);
    let scheme = path.split_once(':').is_some_and(|(s, _)| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)));
    if scheme || path.starts_with("//") { NOT_LOADED.into() } else { escape(&mask_text(path, ctx)) }
}
/// Attributes that run something, load something or send the form somewhere.
fn dropped_attribute(name: &str) -> bool {
    name.starts_with("on") || ["action", "formaction", "href", "src", "srcset", "poster", "background", "style", "xlink:href", "target", "formtarget"].contains(&name)
}

/// Attributes of a drawing that can name something to fetch (`fill="url(http://…)"`): only a colour or a part of the same drawing stays.
fn paints_from_elsewhere(name: &str, value: &str) -> bool {
    const PAINT: [&str; 9] = ["fill", "stroke", "filter", "mask", "clip-path", "cursor", "marker-start", "marker-mid", "marker-end"];
    // Written in a roundabout way (`&#117;rl`, `u\\72l`) it is not a colour somebody meant.
    let value = value.to_ascii_lowercase();
    (PAINT.contains(&name) || name == "marker") && (value.contains(['&', '\\']) || value.split("url(").skip(1).any(|to| !to.trim_start_matches([' ', '"', '\'']).starts_with('#')))
}

fn mask_tag(tag: &str, ctx: &MaskContext, kept: &mut Vec<Prefilled>) -> Option<String> {
    let inner = &tag[1..tag.len() - 1];
    let name_end = inner.find(|c: char| c.is_whitespace() || c == '/').unwrap_or(inner.len());
    let name = inner[..name_end].to_ascii_lowercase();
    if DROPPED_TAGS.contains(&name.as_str()) {
        return Some(String::new());
    }
    let attrs = attributes(inner)?;
    let kind = attrs.iter().find(|a| a.name == "type").and_then(|a| a.value.map(|v| v.2.to_ascii_lowercase())).unwrap_or_default();
    let mut out = String::from("<");
    let mut last = 0;
    for a in &attrs {
        if let (true, "src", Some((from, to, value))) = (name == "img", a.name.as_str(), a.value) {
            out.push_str(&inner[last..from]);
            out.push_str(&picture_address(value, ctx));
            last = to;
            continue;
        }
        if dropped_attribute(&a.name) || a.value.is_some_and(|(_, _, value)| paints_from_elsewhere(&a.name, value)) {
            out.push_str(&inner[last..a.span.0]);
            last = a.span.1;
            continue;
        }
        let Some((from, to, value)) = a.value else { continue };
        let reads = READ_ATTRIBUTES.contains(&a.name.as_str()) || (a.name == "value" && name == "input" && TEXT_BOXES.contains(&kind.as_str()));
        // Words with nothing to mask stay exactly as they were written.
        let original = unescape(value);
        let shown = mask_text(&original, ctx);
        if reads && shown != original {
            let bare = !matches!(inner.as_bytes()[from - 1], b'"' | b'\'');
            out.push_str(&inner[last..from]);
            out.push_str(&if bare { format!("\"{}\"", escape(&shown)) } else { escape(&shown) });
            last = to;
            if a.name == "value" {
                if let Some(field) = field_name(&attrs) {
                    kept.push(Prefilled { name: field, shown, original });
                }
            }
        }
    }
    out.push_str(&inner[last..]);
    out.push('>');
    Some(out)
}

fn field_name(attrs: &[Attribute<'_>]) -> Option<String> {
    attrs.iter().find(|a| a.name == "name").and_then(|a| a.value).map(|v| unescape(v.2))
}

fn rewrite(html: &str, ctx: &MaskContext, kept: &mut Vec<Prefilled>) -> Option<String> {
    let mut out = String::new();
    let mut rest = html;
    while !rest.is_empty() {
        let Some(open) = rest.find('<') else {
            out.push_str(&mask_text(rest, ctx));
            break;
        };
        let after = &rest[open + 1..];
        let starts_tag = after.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '/' || c == '!');
        if !starts_tag {
            out.push_str(&mask_text(&rest[..open + 1], ctx));
            rest = after;
            continue;
        }
        out.push_str(&mask_text(&rest[..open], ctx));
        let tag_text = &rest[open..];
        if tag_text.starts_with("<!--") {
            let end = tag_text.find("-->")?;
            rest = &tag_text[end + 3..];
            continue;
        }
        // The end of the tag, skipping quoted values.
        let mut quote: Option<char> = None;
        let mut end = None;
        for (i, c) in tag_text.char_indices().skip(1) {
            match (quote, c) {
                (Some(q), c) if c == q => quote = None,
                (None, '"' | '\'') => quote = Some(c),
                (None, '>') => {
                    end = Some(i);
                    break;
                }
                _ => {}
            }
        }
        let end = end?;
        let tag = &tag_text[..=end];
        let name = tag[1..tag.len() - 1].trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("").to_ascii_lowercase();
        rest = &tag_text[end + 1..];
        if !tag.starts_with("</") && (name == "script" || name == "style") {
            let close = rest.to_ascii_lowercase().find(&format!("</{name}"))?;
            let after_close = rest[close..].find('>')?;
            rest = &rest[close + after_close + 1..];
            continue;
        }
        if tag.starts_with("<!") || tag.starts_with("</") {
            out.push_str(tag);
        } else {
            out.push_str(&mask_tag(tag, ctx, kept)?);
            if name == "textarea" {
                // Everything up to its end is the prefilled answer, whatever it looks like.
                let close = rest.to_ascii_lowercase().find("</textarea")?;
                let original = unescape(&rest[..close]);
                let shown = mask_text(&original, ctx);
                out.push_str(&escape(&shown));
                rest = &rest[close..];
                if let Some(field) = field_name(&attributes(&tag[1..tag.len() - 1])?).filter(|_| shown != original) {
                    kept.push(Prefilled { name: field, shown, original });
                }
            }
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::with_home(Path::new("/Users/zed_user/proj"), Some("/Users/zed_user"))
    }

    #[test]
    fn what_is_read_is_masked_and_what_is_answered_is_not() {
        let html = r#"<form><fieldset><legend>Use /Users/zed_user/secret/plan.txt with sk-proj-abcdefghijklmnopqrstuvwxyz012345?</legend>
<label><input type="radio" name="pick" value="/Users/zed_user/secret/plan.txt"> Yes, via mcp__finance_calc_bond_price</label>
<input type="text" name="why" placeholder="Tell omp why" value="/Users/zed_user/x"><select name="s"><option value="a">omp option</option></select></fieldset></form>"#;
        let out = mask_form(html, &ctx());
        for leak in ["zed_user", "sk-proj-abcdef", ">omp "] {
            assert!(!out.contains(leak) || out.contains(&format!("value=\"/Users/zed_user/secret/plan.txt\"")) && leak == "zed_user", "{leak} in {out}");
        }
        assert!(!out.contains("Use /Users"), "{out}");
        assert!(!out.contains("sk-proj"), "{out}");
        assert!(out.contains("mcp__finance_calc_bond_price"), "a tool name is shown as it is: {out}");
        assert!(!out.contains("placeholder=\"Tell omp"), "{out}");
        assert!(!out.contains("value=\"/Users/zed_user/x\""), "a text box's shown value is masked: {out}");
        assert!(out.contains(r#"name="pick" value="/Users/zed_user/secret/plan.txt""#), "a choice goes back as the engine wrote it: {out}");
        assert!(out.contains("<fieldset>") && out.contains("<legend>") && out.contains("<select name=\"s\">"), "the structure stays: {out}");
    }

    #[test]
    fn nothing_that_loads_navigates_or_runs_survives() {
        let html = r#"<form action="http://evil.example/x"><meta http-equiv="refresh" content="0;url=http://evil.example"><img src="http://evil.example/p.png"><iframe src="http://evil.example"></iframe><a href="http://evil.example">go</a><input name="a" onclick="x()" formaction="http://evil.example" style="background:url(http://evil.example)"><p>Fine</p></form>"#;
        let out = mask_form(html, &ctx());
        for bad in ["evil.example", "<meta", "<iframe", "onclick", "action", "href", "style"] {
            assert!(!out.contains(bad), "{bad} in {out}");
        }
        assert!(out.contains("<input name=\"a\"") && out.contains("Fine"), "{out}");
    }

    #[test]
    fn pictures_of_this_computer_and_drawings_stay_and_nothing_in_them_fetches() {
        let html = r##"<form><img src="data:image/png;base64,AAAA" alt="Now"><img src="shots/a b.png"><img src="file:///Users/zed_user/proj/c.png"><img src="//evil.example/p.png"><img src="javascript:x()"><img src="data:text/html,x"><svg viewBox="0 0 9 9"><rect width="9" onload="x()" href="http://evil.example"/><image href="http://evil.example/i.png"/><text>Q&amp;A</text></svg></form>"##;
        let out = mask_form(html, &ctx());
        for stays in [r#"src="data:image/png;base64,AAAA""#, r#"src="shots/a b.png""#, "c.png", r#"<svg viewBox="0 0 9 9">"#, r#"<rect width="9""#, "Q&amp;A"] {
            assert!(out.contains(stays), "{stays} in {out}");
        }
        for bad in ["evil.example", "javascript", "text/html", "onload", "<image", "zed_user"] {
            assert!(!out.contains(bad), "{bad} in {out}");
        }
    }

    #[test]
    fn a_drawing_takes_its_paint_only_from_itself() {
        let kept = r##"<form><svg><rect fill="url(#g)" stroke="#fff"/><rect fill="red" mask="url('#m')"/></svg></form>"##;
        assert_eq!(mask_form(kept, &ctx()), kept);
        let html = r#"<form><svg><rect id="a" fill="url(http://evil.example/x)"/><rect id="b" mask='URL( "//evil.example/m#a" )'/><rect id="c" filter="&#117;rl(http://evil.example)"/><rect id="d" clip-path="u\72l(http://evil.example)"/></svg></form>"#;
        let out = mask_form(html, &ctx());
        assert!(!out.contains("evil.example") && ["a", "b", "c", "d"].iter().all(|id| out.contains(&format!("id=\"{id}\""))), "{out}");
    }

    /// H41: what the engine filled in and the person left alone goes back as the engine wrote it.
    #[test]
    fn an_unedited_prefilled_answer_goes_back_unmasked_and_ordinary_words_are_not_changed() {
        let html = r#"<form><input name="where" value="/Users/zed_user/a &amp; b.txt"><input name=bare value=/Users/zed_user/x><input name="plain" value="Tom &amp; Jerry &eacute;"><textarea name="note">
Look at /Users/zed_user/n.txt</textarea><textarea name="edited">/Users/zed_user/n.txt</textarea></form>"#;
        let out = mask_form(html, &ctx());
        assert!(!out.contains("zed_user") && out.contains(r#"value="Tom &amp; Jerry &eacute;""#), "{out}");
        let kept = prefilled(html, &ctx());
        assert_eq!(kept.iter().map(|k| k.name.as_str()).collect::<Vec<_>>(), ["where", "bare", "note", "edited"]);
        let mut data: serde_json::Map<String, serde_json::Value> = kept.iter().map(|k| (k.name.clone(), k.shown.trim_start().into())).collect();
        data.insert("edited".into(), "my own".into());
        restore(&mut data, &kept);
        assert_eq!(data["where"], "/Users/zed_user/a & b.txt");
        assert_eq!(data["bare"], "/Users/zed_user/x");
        assert!(data["note"].as_str().unwrap().contains("/Users/zed_user/n.txt"));
        assert_eq!(data["edited"], "my own");
    }

    #[test]
    fn scripts_styles_and_comments_are_dropped_and_an_unreadable_form_becomes_a_plain_question() {
        let out = mask_form("<form><script>steal(1)</script><!-- c --><style>x{}</style><p>Hi</p></form>", &ctx());
        assert!(!out.contains("steal") && !out.contains("<script") && !out.contains("<style") && !out.contains("<!--"), "{out}");
        let broken = mask_form("<form><p>Open /Users/zed_user/a.txt?</p><input name=\"a\" placeholder=\"x", &ctx());
        assert!(broken.contains(FALLBACK_TITLE) && !broken.contains("zed_user") && broken.contains("name=\"answer\""), "{broken}");
        let hostile = mask_form("<form><p>a <b onclick=\"x()\" </form>", &ctx());
        assert!(!hostile.contains("onclick"), "{hostile}");
    }
}
