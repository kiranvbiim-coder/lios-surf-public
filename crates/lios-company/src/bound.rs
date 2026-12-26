use serde_json::Value;

/// Most text one Company answer may put in front of the model.
pub const MODEL_TEXT_LIMIT: usize = 64 * 1024;

/// Text bounded for the model. `omitted` counts the list items (or lines) left out; 0 when nothing was cut.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelText {
    pub text: String,
    pub omitted: usize,
}

fn more_note(omitted: usize, what: &str) -> String {
    format!("…and {omitted} more{what}. Ask for a narrower list.")
}

/// Cuts `text` to at most `limit` bytes. A JSON answer keeps whole leading items of its longest list and says how many are
/// left out ("…and 37 more."); anything else is cut at a line end and says how many lines are left out.
pub fn bound_for_model(text: &str, limit: usize) -> ModelText {
    if text.len() <= limit {
        return ModelText {
            text: text.to_string(),
            omitted: 0,
        };
    }
    if let Ok(mut value) = serde_json::from_str::<Value>(text) {
        if let Some(done) = cut_list(&mut value, limit) {
            return done;
        }
    }
    cut_lines(text, limit)
}

/// The path of the longest array directly in `value` or one of its object members.
fn longest_array(value: &Value) -> Option<Option<String>> {
    let size = |v: &Value| serde_json::to_string(v).map_or(0, |s| s.len());
    match value {
        Value::Array(_) => Some(None),
        Value::Object(map) => map
            .iter()
            .filter(|(_, v)| v.as_array().is_some_and(|a| a.len() > 1))
            .max_by_key(|(_, v)| size(v))
            .map(|(k, _)| Some(k.clone())),
        _ => None,
    }
}

fn cut_list(value: &mut Value, limit: usize) -> Option<ModelText> {
    let path = longest_array(value)?;
    let total = match &path {
        None => value.as_array()?.len(),
        Some(key) => value.get(key)?.as_array()?.len(),
    };
    let render = |value: &Value, omitted: usize| {
        let body = serde_json::to_string(value).unwrap_or_default();
        format!("{body}\n{}", more_note(omitted, ""))
    };
    let mut keep = total;
    loop {
        if keep == 0 {
            return None;
        }
        keep -= 1;
        let list = match &path {
            None => value.as_array_mut()?,
            Some(key) => value.get_mut(key)?.as_array_mut()?,
        };
        list.truncate(keep);
        let out = render(value, total - keep);
        if out.len() <= limit {
            return Some(ModelText {
                text: out,
                omitted: total - keep,
            });
        }
        // Halve the work for long lists: drop a tenth at a time while far over the limit.
        if out.len() > limit * 2 && keep > 20 {
            keep -= keep / 10;
        }
    }
}

fn cut_lines(text: &str, limit: usize) -> ModelText {
    let reserve = 80;
    let mut end = limit.saturating_sub(reserve).min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let cut = text[..end].rfind('\n').unwrap_or(end);
    let omitted = text[cut..]
        .lines()
        .filter(|l| !l.trim().is_empty())
        .count()
        .max(1);
    ModelText {
        text: format!("{}\n{}", &text[..cut], more_note(omitted, " lines")),
        omitted,
    }
}
