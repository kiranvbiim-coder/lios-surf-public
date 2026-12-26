//! What this LiOS-Surf was built to expect of Company's tools, checked every time a Company is connected or looked at again.
//! The contract for each tool is read from what Company says it is (never guessed), so a Company that changed under us would be
//! followed; but a tool Pi treats as a plain read gets no card, so a read that turned into a change, a read tool that is gone, or
//! markings that stopped being understood must never be absorbed quietly. Those cases are refused in words instead.
//! The table below is held to a committed snapshot of Company's catalogue by `tests/drift.rs`; regenerate the snapshot with
//! `scripts/refresh-company-catalogue.sh`.

use crate::capabilities::{Effect, Noun};
use crate::client::ListedTool;
use crate::problem::CompanyProblem;

/// What Pi assumes a Company tool does to records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Assumed {
    Read,
    Change,
}

/// Every Company tool Pi maps to a noun, by Company's dotted id, with the class Pi relies on (only read versus change matters:
/// whether Company asks a person to approve a change is Company's own rule and Pi follows what it reports).
pub const ASSUMED: &[(&str, Assumed)] = &[
    ("lios.client.read", Assumed::Read),
    ("lios.deal.read", Assumed::Read),
    ("lios.invoice.read", Assumed::Read),
    ("lios.task.read", Assumed::Read),
    ("lios.project_more.read", Assumed::Read),
    ("lios.client_experience.read", Assumed::Read),
    ("lios.project.search", Assumed::Read),
    ("lios.project.continuity", Assumed::Read),
    ("lios.deal.write", Assumed::Change),
    ("lios.deals.write", Assumed::Change),
    ("lios.invoice.write", Assumed::Change),
    ("lios.clients_more.write", Assumed::Change),
    ("lios.project_setup.write", Assumed::Change),
    ("lios.project_more.write", Assumed::Change),
    ("lios.client_experience.write", Assumed::Change),
    ("lios.task.write", Assumed::Change),
    ("lios.client.manage", Assumed::Change),
    ("lios.deal.approve", Assumed::Change),
    ("lios.deals.confirm", Assumed::Change),
    ("lios.invoice.act", Assumed::Change),
    ("lios.invoices.confirm", Assumed::Change),
    ("lios.clients_more.confirm", Assumed::Change),
    ("lios.project_setup.confirm", Assumed::Change),
    ("lios.project_more.confirm", Assumed::Change),
    ("lios.client_experience.confirm", Assumed::Change),
    ("lios.task.trash", Assumed::Change),
];

/// `None` when what Company lists fits what Pi expects; else the one sentence to show. A whole noun that is absent is not drift
/// (an older Company; `Capabilities::describe_all_missing` says so). Drift is: a tool in the table listed with the other class, or
/// a noun that has tools listed but none of its read tools.
pub fn drift(listed: &[ListedTool]) -> Option<CompanyProblem> {
    for tool in listed {
        if let Some((_, assumed)) = ASSUMED.iter().find(|(id, _)| *id == tool.info.id) {
            let is_read = tool.info.effect == Effect::Read;
            if is_read != (*assumed == Assumed::Read) {
                return Some(CompanyProblem::version_mismatch());
            }
        }
    }
    for noun in crate::capabilities::ALL_NOUNS {
        let mine = |id: &str| Noun::of_tool(id) == Some(noun);
        let any = listed.iter().any(|t| mine(&t.info.id));
        let reads = ASSUMED
            .iter()
            .filter(|(id, a)| *a == Assumed::Read && mine(id))
            .any(|(id, _)| listed.iter().any(|t| t.info.id == *id));
        if any && !reads {
            return Some(CompanyProblem::version_mismatch());
        }
    }
    None
}
