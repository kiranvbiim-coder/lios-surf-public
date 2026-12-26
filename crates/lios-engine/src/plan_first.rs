//! "Plan first": the AI only looks and writes a plan, and nothing is changed until the person presses "Do it" (Quinn, 24 December 2026). It is "Only talk" with a
//! task: the host refuses every change as it does there, our hook (`before-tool.js`) tells the AI what is wanted, and "Do it" brings back what the AI was allowed
//! before. Like that choice it holds in every chat, and over a restart.

use std::io;

use serde::{Deserialize, Serialize};

use crate::{PermissionMode, Permissions, Profile};

/// Beside "only-talk". While it is there, the hook tells the AI to plan.
pub(crate) const FILE: &str = "plan-first.json";

#[derive(Serialize, Deserialize)]
struct Was {
    was: PermissionMode,
}

pub fn is_on(profile: &Profile) -> bool {
    profile.root().join(FILE).exists()
}

/// From the next step on nothing is changed.
pub fn begin(profile: &Profile, permissions: &Permissions) -> io::Result<()> {
    if is_on(profile) {
        return Ok(());
    }
    // Who may only talk already is asked before changes when the plan is done, as whoever leaves "Only talk" is.
    let was = Some(permissions.get()).filter(|m| *m != PermissionMode::Plan).unwrap_or(PermissionMode::Project);
    crate::safe_file::write(&profile.root().join(FILE), &serde_json::to_vec(&Was { was })?)?;
    if let Err(e) = profile.talk_only() {
        over(profile)?;
        return Err(e);
    }
    permissions.set_governance(profile.governance());
    permissions.set(PermissionMode::Plan);
    Ok(())
}

/// The plan is done or no longer wanted: the AI may do again what it might before. If that is not known any more, it asks before changes.
pub fn end(profile: &Profile, permissions: &Permissions) -> io::Result<()> {
    if !is_on(profile) {
        return Ok(());
    }
    let was = crate::safe_file::read::<Option<Was>>(&profile.root().join(FILE)).ok().flatten().map_or(PermissionMode::Project, |w| w.was);
    profile.set_autonomy(Permissions::autonomy_for(was))?;
    over(profile)?;
    permissions.set_governance(profile.governance());
    permissions.set(was);
    Ok(())
}

/// Another choice was made about what the AI may do: that one holds, and nothing is planned any more.
pub fn over(profile: &Profile) -> io::Result<()> {
    match std::fs::remove_file(profile.root().join(FILE)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_allowed_before_comes_back_and_nothing_more() {
        let dir = std::env::temp_dir().join(format!("lios-plan-first-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let profile = Profile::create(&dir).unwrap();
        for (was, then) in [(PermissionMode::Auto, PermissionMode::Auto), (PermissionMode::Project, PermissionMode::Project), (PermissionMode::AskAll, PermissionMode::AskAll), (PermissionMode::Plan, PermissionMode::Project)] {
            let permissions = Permissions::default();
            permissions.set(was);
            begin(&profile, &permissions).unwrap();
            begin(&profile, &permissions).unwrap(); // pressed twice: what was before is not forgotten
            assert!(permissions.get() == PermissionMode::Plan && is_on(&profile) && profile.talks_only());
            // The app is started again while a plan is made.
            let again = Permissions::default();
            again.set_governance(profile.governance());
            assert_eq!(again.get(), PermissionMode::Plan);
            end(&profile, &again).unwrap();
            assert_eq!((again.get(), is_on(&profile), profile.talks_only()), (then, false, false), "{was:?}");
        }
        let permissions = Permissions::default();
        begin(&profile, &permissions).unwrap();
        std::fs::write(dir.join(FILE), "broken").unwrap();
        end(&profile, &permissions).unwrap();
        assert_eq!(permissions.get(), PermissionMode::Project, "not known any more: it asks");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
