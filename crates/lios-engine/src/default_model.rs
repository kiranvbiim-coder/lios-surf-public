//! Which model a freshly connected account starts on. The rule, in words:
//!
//! 1. Only models of the account that just connected are considered, and only those the engine listed *after* the sign-in
//!    (so a model the account cannot call is never offered: the list is the engine's own, refreshed after login).
//! 2. Models that are small, previews, dated duplicates (`...-20251001`) or not for chat are left out, unless nothing else is left.
//! 3. The newest version wins (`5.5` beats `4.8`; a name with no number ranks last).
//! 4. On a tie the everyday tier of a family wins over the big or small one (`sonnet`, `sol`, `terra`, then `opus`, `astra`, `pro`).
//! 5. Still tied: the engine's own order.
//!
//! [`rank`] returns the whole ordered list so the caller can fall back to the next one if the first is refused.

use crate::engine::ModelChoice;

const NOT_GENERAL: [&str; 14] = [
    "mini", "nano", "lite", "haiku", "preview", "beta", "embedding", "embed", "audio", "image", "tts", "realtime", "transcribe", "moderation",
];
const TIERS: [&str; 6] = ["sonnet", "sol", "terra", "opus", "astra", "pro"];

fn text(m: &ModelChoice) -> String {
    format!("{} {}", m.id, m.name).to_lowercase()
}

fn is_general(m: &ModelChoice) -> bool {
    let words: Vec<String> = text(m).split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_owned).collect();
    !NOT_GENERAL.iter().any(|n| words.iter().any(|w| w == n)) && !is_dated(&m.id)
}

/// `claude-haiku-4-5-20251001`: a date-stamped copy of a model that is also listed without the date.
fn is_dated(id: &str) -> bool {
    id.rsplit(['-', '.']).next().is_some_and(|last| last.len() == 8 && last.bytes().all(|b| b.is_ascii_digit()))
}

/// The version in a model's friendly name or id, as numbers: `GPT-6.3 Astra` -> [6, 3]; `claude-opus-4-8` -> [4, 8].
fn version(m: &ModelChoice) -> Vec<u32> {
    static NUMBER: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\d+(?:[.\-]\d{1,3})*").expect("a fixed pattern"));
    let first = |s: &str| NUMBER.find(s).map(|f| f.as_str().split(['.', '-']).filter_map(|n| n.parse().ok()).collect::<Vec<u32>>());
    first(&m.name).or_else(|| first(&m.id)).unwrap_or_default()
}

fn tier(m: &ModelChoice) -> usize {
    let t = text(m);
    TIERS.iter().position(|name| t.contains(name)).unwrap_or(TIERS.len())
}

/// Every model of `provider`, best default first.
pub fn rank(provider: &str, models: &[ModelChoice]) -> Vec<ModelChoice> {
    let mine: Vec<(usize, &ModelChoice)> = models.iter().filter(|m| m.provider == provider && !crate::engine::too_small(m.context_window)).enumerate().collect();
    let general: Vec<(usize, &ModelChoice)> = mine.iter().copied().filter(|(_, m)| is_general(m)).collect();
    let mut pool = if general.is_empty() { mine } else { general };
    pool.sort_by(|(ia, a), (ib, b)| version(b).cmp(&version(a)).then(tier(a).cmp(&tier(b))).then(ia.cmp(ib)));
    pool.into_iter().map(|(_, m)| m.clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(provider: &str, id: &str, name: &str) -> ModelChoice {
        ModelChoice { provider: provider.into(), id: id.into(), name: name.into(), reasoning: true, context_window: None }
    }

    fn ids(list: &[ModelChoice]) -> Vec<&str> {
        list.iter().map(|m| m.id.as_str()).collect()
    }

    #[test]
    fn the_newest_version_of_the_provider_wins_and_other_providers_are_ignored() {
        let list = vec![
            m("openai-codex", "gpt-5.6-luna", "GPT-5.6 Luna"),
            m("openai-codex", "gpt-6.3-astra", "GPT-6.3 Astra"),
            m("openai-codex", "gpt-6.2-sol", "GPT-6.2 Sol"),
            m("openai-codex", "gpt-6.1-sol", "GPT-6.1 Sol"),
            m("anthropic", "claude-opus-9", "Claude Opus 9"),
        ];
        assert_eq!(ids(&rank("openai-codex", &list)), ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-5.6-luna"]);
        assert!(rank("nobody", &list).is_empty());
    }

    #[test]
    fn a_model_that_holds_too_little_is_never_taken() {
        let mut small = m("apple", "on-device", "On device");
        small.context_window = Some(8_192);
        let mut big = m("apple", "cloud", "Cloud");
        big.context_window = Some(64_000);
        assert_eq!(ids(&rank("apple", &[small.clone(), big])), ["cloud"]);
        assert!(rank("apple", &[small]).is_empty());
    }

    #[test]
    fn a_ten_beats_a_nine_by_number_not_by_text() {
        let list = vec![m("p", "x-9", "X 9"), m("p", "x-10", "X 10"), m("p", "x-9.5", "X 9.5")];
        assert_eq!(ids(&rank("p", &list)), ["x-10", "x-9.5", "x-9"]);
    }

    #[test]
    fn small_previews_and_dated_copies_come_last_unless_nothing_else_exists() {
        let list = vec![
            m("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"),
            m("anthropic", "claude-sonnet-4-5-20250929", "Claude Sonnet 4.5"),
            m("anthropic", "claude-sonnet-4-5", "Claude Sonnet 4.5"),
            m("anthropic", "claude-opus-4-8", "Claude Opus 4.8"),
        ];
        let ranked = ranked_ids(&list);
        assert_eq!(ranked, ["claude-opus-4-8", "claude-sonnet-4-5"], "small and dated models are not defaults");
        let only_small = vec![m("p", "tiny-mini", "Tiny Mini 2"), m("p", "tiny-nano", "Tiny Nano 3")];
        assert_eq!(ids(&rank("p", &only_small)), ["tiny-nano", "tiny-mini"], "with nothing else, the small ones are used");
    }

    fn ranked_ids(list: &[ModelChoice]) -> Vec<String> {
        rank("anthropic", list).into_iter().map(|m| m.id).collect()
    }

    #[test]
    fn on_a_version_tie_the_everyday_tier_wins() {
        let list = vec![m("anthropic", "claude-opus-5-5", "Claude Opus 5.5"), m("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"), m("anthropic", "claude-mythos-5-5", "Claude Mythos 5.5")];
        assert_eq!(ranked_ids(&list)[0], "claude-sonnet-5-5");
    }

    #[test]
    fn a_name_without_a_number_ranks_after_numbered_ones_and_an_empty_list_has_no_default() {
        let list = vec![m("openai-codex", "gpt-daybreak-blue-latest", "Daybreak Blue"), m("openai-codex", "gpt-6-sol", "GPT-6 Sol")];
        assert_eq!(ids(&rank("openai-codex", &list))[0], "gpt-6-sol");
        assert!(rank("openai-codex", &[]).is_empty());
    }
}
