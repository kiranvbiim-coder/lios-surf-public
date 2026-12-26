use std::collections::BTreeMap;

/// Pi's nouns for Company work (rule R4). A quote is a stage of a deal, not a noun of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Noun {
    Client,
    Deal,
    Project,
    Invoice,
    Deliverable,
}

pub const ALL_NOUNS: [Noun; 5] = [
    Noun::Client,
    Noun::Deal,
    Noun::Project,
    Noun::Invoice,
    Noun::Deliverable,
];

impl Noun {
    /// How the person says it: "clients", "quotes and deals".
    pub fn plural(self) -> &'static str {
        match self {
            Noun::Client => "clients",
            Noun::Deal => "deals and quotes",
            Noun::Project => "projects and tasks",
            Noun::Invoice => "invoices",
            Noun::Deliverable => "deliverables and client reports",
        }
    }

    /// The sentence a missing noun gets. The activity is named the way the person would ask for it.
    pub fn missing_sentence(self) -> &'static str {
        match self {
            Noun::Client => {
                "This Company is on an older version; working with clients from Pi needs the update."
            }
            Noun::Deal => "This Company is on an older version; quotes from Pi need the update.",
            Noun::Project => {
                "This Company is on an older version; projects and tasks from Pi need the update."
            }
            Noun::Invoice => {
                "This Company is on an older version; invoicing from Pi needs the update."
            }
            Noun::Deliverable => {
                "This Company is on an older version; deliverables from Pi need the update."
            }
        }
    }

    /// The noun a Company tool id belongs to, by its dotted id (`lios.client.read`, `lios.deals.confirm`, …).
    pub fn of_tool(id: &str) -> Option<Noun> {
        let mut parts = id.split('.');
        if parts.next()? != "lios" {
            return None;
        }
        match parts.next()? {
            "client" | "clients_more" => Some(Noun::Client),
            "deal" | "deals" => Some(Noun::Deal),
            "project" | "project_more" | "project_setup" | "task" => Some(Noun::Project),
            "invoice" | "invoices" => Some(Noun::Invoice),
            // Company has no tool literally named "deliverable": what a client receives and signs off (the client experience:
            // shared updates, approvals, the client-facing view) is the closest thing, so Pi's "deliverable" maps there.
            "client_experience" => Some(Noun::Deliverable),
            _ => None,
        }
    }
}

/// How a listed tool behaves, as Company marks it (`_meta["lios/sideEffect"]` and `["lios/approval"]`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    Read,
    Change,
    /// A change Company's own rules make a person approve in Company first.
    ChangeNeedsApproval,
}

/// One tool Company lists: its dotted id and how it behaves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolInfo {
    pub id: String,
    pub effect: Effect,
}

impl ToolInfo {
    pub fn new(id: impl Into<String>, effect: Effect) -> Self {
        ToolInfo {
            id: id.into(),
            effect,
        }
    }
}

/// What one noun can do on this Company.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct NounAccess {
    pub read: bool,
    pub change: bool,
    pub change_with_approval: bool,
}

impl NounAccess {
    pub fn exists(self) -> bool {
        self.read || self.change || self.change_with_approval
    }
}

/// Which of Pi's nouns this connection can use, from the tools Company lists for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Capabilities {
    nouns: BTreeMap<Noun, NounAccess>,
}

impl Capabilities {
    pub fn from(tools: &[ToolInfo]) -> Self {
        let mut nouns: BTreeMap<Noun, NounAccess> = ALL_NOUNS
            .iter()
            .map(|n| (*n, NounAccess::default()))
            .collect();
        for tool in tools {
            let Some(noun) = Noun::of_tool(&tool.id) else {
                continue;
            };
            let access = nouns.entry(noun).or_default();
            match tool.effect {
                Effect::Read => access.read = true,
                Effect::Change => access.change = true,
                Effect::ChangeNeedsApproval => access.change_with_approval = true,
            }
        }
        Capabilities { nouns }
    }

    pub fn access(&self, noun: Noun) -> NounAccess {
        self.nouns.get(&noun).copied().unwrap_or_default()
    }

    pub fn has(&self, noun: Noun) -> bool {
        self.access(noun).exists()
    }

    pub fn available(&self) -> Vec<Noun> {
        ALL_NOUNS.iter().copied().filter(|n| self.has(*n)).collect()
    }

    pub fn missing(&self) -> Vec<Noun> {
        ALL_NOUNS
            .iter()
            .copied()
            .filter(|n| !self.has(*n))
            .collect()
    }

    /// The plain sentence for a noun this Company cannot do, or `None` when it can.
    pub fn describe_missing(&self, noun: Noun) -> Option<String> {
        (!self.has(noun)).then(|| noun.missing_sentence().to_string())
    }

    /// One sentence for everything missing; `None` when nothing is.
    pub fn describe_all_missing(&self) -> Option<String> {
        let missing = self.missing();
        match missing.as_slice() {
            [] => None,
            [one] => Some(one.missing_sentence().to_string()),
            many => {
                let names: Vec<&str> = many.iter().map(|n| n.plural()).collect();
                let (last, rest) = names.split_last()?;
                Some(format!(
                    "This Company is on an older version; {} and {} from Pi need the update.",
                    rest.join(", "),
                    last
                ))
            }
        }
    }
}
