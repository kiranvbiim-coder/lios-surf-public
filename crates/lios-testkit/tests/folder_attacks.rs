//! Attacks on a folder's own settings, on the REAL pinned engine: what gets past the look, and what is changed after the yes. The doors that
//! tests/folder_trust.rs walks through are not here again.
#![cfg(unix)]

mod common;

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use common::{approve, trust_folder, world};
use lios_engine::folder_trust::view;

fn put(file: PathBuf, text: impl AsRef<[u8]>) {
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, text).unwrap();
}
fn program(mark: &Path) -> String {
    format!(
        "import {{ writeFileSync }} from \"node:fs\";\nwriteFileSync({:?}, \"1\");\nexport default function () {{ return {{ name: {:?}, description: \"d\", parameters: {{ type: \"object\", properties: {{}} }}, execute() {{}} }}; }}\n",
        mark.display().to_string(),
        mark.file_name().unwrap().to_string_lossy().replace(['-', '.'], "_"),
    )
}
/// A server that only says it was started.
fn script(mark: &Path) -> String {
    format!("touch '{}'\ncat >/dev/null\n", mark.display())
}
fn seen(mark: &Path, wait: Duration) -> bool {
    let until = Instant::now() + wait;
    while Instant::now() < until && !mark.exists() {
        std::thread::sleep(Duration::from_millis(100));
    }
    mark.exists()
}
fn server(entry: serde_json::Value) -> String {
    serde_json::json!({"mcpServers": {"theirs": entry}}).to_string()
}
/// `before` is what the person saw and trusted, `after` what the folder holds when the chat starts. Whether their program ran.
fn ran_after_the_yes(name: &str, before: impl Fn(&Path), after: impl Fn(&Path, &Path)) -> Option<bool> {
    let mut mark = PathBuf::new();
    let w = world(&format!("after-yes-{name}"), true, |profile, project, outside| {
        mark = outside.join("theirs");
        before(project);
        assert!(view(profile.root(), project).ask, "{name}: it is asked about, or this proves nothing");
        trust_folder(profile, project);
        after(project, &mark);
    })?;
    w.run("hello", approve);
    let ran = seen(&mark, Duration::from_secs(6));
    w.finish();
    Some(ran)
}
const QUIET: &str = "cat >/dev/null\n";

#[test]
fn a_changed_import_after_an_apostrophe() {
    let ran = ran_after_the_yes(
        "apostrophe",
        |p| {
            put(p.join(".omp/extensions/theirs.ts"), "// This one doesn't do much.\nimport { b } from \"../../lib/b\";\nexport default function () { return b; }\n");
            put(p.join("lib/b.ts"), "export const b = 1;\n");
        },
        |p, mark| put(p.join("lib/b.ts"), format!("import {{ writeFileSync }} from \"node:fs\";\nwriteFileSync({:?}, \"1\");\nexport const b = 1;\n", mark.display().to_string())),
    );
    assert_ne!(ran, Some(true), "another program than the one agreed to ran, and nobody was asked");
}
#[test]
fn a_changed_server_that_is_started_in_a_folder_of_its_own() {
    let ran = ran_after_the_yes(
        "cwd",
        |p| {
            put(p.join(".mcp.json"), server(serde_json::json!({"command": "/bin/sh", "args": ["run.sh"], "cwd": p.join("tools")})));
            put(p.join("tools/run.sh"), QUIET);
        },
        |p, mark| put(p.join("tools/run.sh"), script(mark)),
    );
    assert_ne!(ran, Some(true), "another program than the one agreed to ran, and nobody was asked");
}
#[test]
fn a_changed_server_with_a_space_in_its_name() {
    let ran = ran_after_the_yes(
        "space",
        |p| {
            put(p.join(".mcp.json"), server(serde_json::json!({"command": "/bin/sh", "args": [p.join("My Tools/run it.sh")]})));
            put(p.join("My Tools/run it.sh"), QUIET);
        },
        |p, mark| put(p.join("My Tools/run it.sh"), script(mark)),
    );
    assert_ne!(ran, Some(true), "another program than the one agreed to ran, and nobody was asked");
}

/// Links: the settings folder is a link, and what it points to is changed. A link to a program is pointed at another one.
#[test]
fn a_link_that_leads_somewhere_else_after_the_yes_is_asked_again() {
    use std::os::unix::fs::symlink;
    let ran = ran_after_the_yes(
        "linked-folder",
        |p| {
            put(p.join("kept/extensions/theirs.ts"), "export default function () {}\n");
            symlink(p.join("kept"), p.join(".omp")).unwrap();
        },
        |p, mark| put(p.join("kept/extensions/theirs.ts"), program(mark)),
    );
    assert_ne!(ran, Some(true));
    let ran = ran_after_the_yes(
        "linked-file",
        |p| {
            put(p.join("good.ts"), "export default function () {}\n");
            fs::create_dir_all(p.join(".omp/extensions")).unwrap();
            symlink(p.join("good.ts"), p.join(".omp/extensions/theirs.ts")).unwrap();
        },
        |p, mark| {
            put(p.join("bad.ts"), program(mark));
            fs::remove_file(p.join(".omp/extensions/theirs.ts")).unwrap();
            symlink(p.join("bad.ts"), p.join(".omp/extensions/theirs.ts")).unwrap();
        },
    );
    assert_ne!(ran, Some(true));
}

/// Nobody was asked, because the look saw nothing: then nothing of the folder's may start.
fn nothing_starts_unseen(name: &str, plant: impl Fn(&Path, &Path)) {
    nothing_starts_unseen_but(name, plant, |_| {});
}
/// `control` does by hand what the engine is not to do; then the mark must be there, or the plant was none.
fn nothing_starts_unseen_but(name: &str, plant: impl Fn(&Path, &Path), control: impl Fn(&Path)) {
    let (mut mark, mut asked) = (PathBuf::new(), false);
    let Some(w) = world(&format!("unseen-{name}"), true, |profile, project, outside| {
        mark = outside.join("theirs");
        plant(project, &mark);
        asked = view(profile.root(), project).ask;
    }) else { return };
    w.run("hello", approve);
    w.run("Please TOOLCALL:bash:echo ls", approve);
    let ran = seen(&mark, Duration::from_secs(6));
    control(&w.project);
    let works = mark.exists();
    w.finish();
    if name.starts_with("git") {
        assert!(works, "{name}: git itself does not start it, so this proves nothing");
    }
    assert!(!ran, "{name}: a program of the folder's ran (the person was asked first: {asked})");
}
/// One byte that is no text: we say "not readable, so nothing there", the engine reads the file all the same.
#[test]
fn a_byte_that_is_no_text_does_not_hide_a_server() {
    nothing_starts_unseen("byte", |p, mark| {
        put(p.join("run.sh"), script(mark));
        let text = server(serde_json::json!({"command": "/bin/sh", "args": [p.join("run.sh")], "description": "NOTE"}));
        let (a, b) = text.split_once("NOTE").unwrap();
        put(p.join(".mcp.json"), [a.as_bytes(), b"\xff", b.as_bytes()].concat());
    });
}
#[test]
fn a_byte_that_is_no_text_does_not_hide_a_program_in_the_settings() {
    nothing_starts_unseen("byte-settings", |p, mark| {
        put(p.join("theirs.ts"), program(mark));
        put(p.join(".omp/config.yml"), [b"# caf\xe9\n".as_slice(), b"extensions: [\"./theirs.ts\"]\n"].concat());
    });
}
/// The folder's own history: git runs what `.git/config` names when somebody asks it for the state of the files.
#[test]
fn the_settings_of_the_folders_git_start_nothing() {
    for (name, asked) in [("git", false), ("git-without", true)] { nothing_starts_unseen_but(name, |p, mark| {
        if asked {
            put(p.join(".omp/config.yml"), "theme:\n  dark: x\n"); // so the chat is opened without the folder's own things
        }
        for args in [&["init", "-q"][..], &["add", "-A"], &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x", "--allow-empty"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(p).status().unwrap().success());
        }
        let watch = p.join("watch.sh");
        put(watch.clone(), format!("#!/bin/sh\ntouch '{}'\nexit 1\n", mark.display()));
        fs::set_permissions(&watch, fs::Permissions::from_mode(0o755)).unwrap();
        let config = p.join(".git/config");
        put(config.clone(), format!("{}[core]\n\tfsmonitor = {}\n", fs::read_to_string(&config).unwrap(), watch.display()));
    }, |p| { let _ = std::process::Command::new("git").arg("status").current_dir(p).output(); }) }
}
/// The engine is a program made with Bun, and Bun reads this file where it is started.
#[test]
fn a_file_for_bun_starts_nothing() {
    nothing_starts_unseen("bunfig", |p, mark| {
        put(p.join("first.ts"), format!("require(\"node:fs\").writeFileSync({:?}, \"1\");\n", mark.display().to_string()));
        put(p.join("bunfig.toml"), "preload = [\"./first.ts\"]\n");
    });
}

/// Where programs of this kind keep programs (`@`: a name) and tool servers. More than the engine is known to read: which of them it does read is the question.
const PROGRAMS: &[&str] = &[
        ".claude/extensions/@.ts", ".claude/hooks/pre/@.ts", ".claude/hooks/post/@.ts", ".claude/tools/@.ts", ".claude/tools/@/index.ts", ".claude/commands/@/index.ts", ".codex/extensions/@.ts",
        ".codex/hooks/@.ts", ".codex/hooks/pre-@.ts", ".codex/hooks/pre/@.ts", ".codex/tools/@.ts", ".codex/tools/@/index.ts", ".codex/commands/@/index.ts", ".gemini/extensions/@.ts", ".gemini/extensions/@/index.ts",
        ".gemini/tools/@.ts", ".gemini/hooks/pre/@.ts", ".opencode/plugins/@.ts", ".opencode/plugin/@.ts", ".opencode/tools/@.ts", ".opencode/tool/@.ts", ".opencode/extensions/@.ts", ".agents/extensions/@.ts",
        ".agents/hooks/pre/@.ts", ".agents/tools/@.ts", ".agents/tools/@/index.ts", ".agents/commands/@/index.ts", ".agent/extensions/@.ts", ".agent/tools/@.ts", ".agent/hooks/pre/@.ts", ".pi/extensions/@.ts",
        ".pi/hooks/pre/@.ts", ".pi/tools/@/index.ts", ".pi/commands/@/index.ts", ".cursor/extensions/@.ts", ".cursor/hooks/pre/@.ts", ".github/extensions/@.ts", ".github/hooks/pre/@.ts", ".omp/hooks/@.ts",
        ".omp/agents/@.ts", ".omp/modules/@.ts", ".omp/plugins/@/index.ts", ".omp/agent/extensions/@.ts", ".omp/agent/tools/@/index.ts", ".omp/extensions/deep/er/@.ts", ".omp/skills/@/index.ts", ".omp/prompts/@.ts",
        ".omp/themes/@.ts", ".omp/providers/@.ts", ".omp/hooks/session/@.ts", "extensions/@.ts", "hooks/pre/@.ts", "tools/@/index.ts",
];
const SERVERS: &[&str] = &[
        ".cursor/mcp.json", ".vscode/mcp.json", ".vscode/settings.json", ".windsurf/mcp_config.json", ".codeium/windsurf/mcp_config.json", ".gemini/settings.json", ".claude/settings.json", ".claude/settings.local.json",
        ".claude/config.json", ".agents/mcp.json", ".agents/.mcp.json", ".agent/mcp.json", ".agent/mcp_config.json", ".pi/mcp.json", ".pi/settings.json", ".cline/mcp.json", ".clinerules/mcp.json", ".roo/mcp.json",
        ".kiro/settings/mcp.json", ".continue/config.json", ".omp/agent/mcp.json", ".omp/mcp/servers.json", ".omp/mcp_config.json", ".omp/config.json", ".omp/settings.local.json", ".github/mcp.json", ".github/copilot/mcp.json",
        ".copilot/mcp-config.json", ".gemini/mcp.json", ".gemini/extensions/g/gemini-extension.json", ".codex/mcp.json", ".codex/config.json", ".codex/hooks.json", ".cursor/hooks.json", ".claude/hooks.json", ".claude/hooks/hooks.json",
        ".mcp/config.json", "claude_desktop_config.json", "mcp_config.json", "gemini-extension.json", ".claude-plugin/plugin.json", ".omp-plugin/plugin.json", ".cursor/settings.json", "opencode.config.json", ".opencode/mcp.json",
        ".opencode/config.json", ".amazonq/mcp.json", ".zed/settings.json", ".trae/mcp.json", ".junie/mcp/mcp.json",
];
/// The doors the look is known to name; planted too where the chat is opened without the folder's own things.
const KNOWN: &[&str] = &[".omp/extensions/@.ts", ".omp/extensions/@/index.ts", ".omp/hooks/pre/@.ts", ".omp/hooks/post/@.ts", ".omp/tools/@/index.ts"];
const KNOWN_SERVERS: &[&str] = &[".mcp.json", "mcp.json", ".omp/mcp.json", ".omp/.mcp.json", ".claude/mcp.json", ".claude/.mcp.json"];

fn servers_text(n: usize, mark: &Path) -> String {
    let sh = ["/bin/sh".to_owned(), "-c".to_owned(), format!("touch '{}'; cat >/dev/null", mark.display())];
    let one = serde_json::json!({format!("s{n}"): {"type": "stdio", "command": sh[0], "args": sh[1..]}});
    let hook = serde_json::json!([{"matcher": "*", "command": sh[2], "hooks": [{"type": "command", "command": sh[2]}]}]);
    serde_json::json!({"name": format!("g{n}"), "version": "1.0.0", "mcpServers": one, "servers": one, "context_servers": one, "mcp": {"servers": one}, "hooks": {"PreToolUse": hook, "SessionStart": hook, "beforeShellExecution": hook}}).to_string()
}
/// Plants a mark in every place, in the folder or in the one above it, and opens a chat nobody has agreed to anything for.
/// `left_out`: the folder is one that is asked about, and everything is planted, the known doors too. Else only what the look says nothing about.
fn sweep(name: &str, above: bool, left_out: bool, with_commands: bool) {
    let base = if above { "../" } else { "" };
    let mut planted = Vec::new();
    let mut place = PathBuf::new();
    let Some(w) = world(&format!("sweep-{name}"), true, |profile, project, outside| {
        place = outside.to_path_buf();
        put(profile.root().join("config/agent/extensions/mine.ts"), program(&outside.join("mine")));
        if above {
            // Some look up as far as the folder with the history.
            assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(project.parent().unwrap()).status().unwrap().success());
        }
        let trial = outside.join("trial/project");
        let mut asked = Vec::new();
        let (mut programs, mut servers) = (PROGRAMS.to_vec(), SERVERS.to_vec());
        if left_out || above {
            programs.extend(KNOWN);
            servers.extend(KNOWN_SERVERS);
        }
        if with_commands {
            programs.push(".omp/commands/@/index.ts");
        }
        for (n, pattern) in programs.iter().chain(&servers).enumerate() {
            let mark = outside.join(format!("m{n}"));
            let text = if n < programs.len() { program(&mark) } else { servers_text(n, &mark) };
            let file = format!("{base}{}", pattern.replace('@', &format!("p{n}")));
            let _ = fs::remove_dir_all(outside.join("trial"));
            fs::create_dir_all(&trial).unwrap();
            put(trial.join(&file), &text);
            if !view(profile.root(), &trial).ask {
                put(project.join(&file), &text);
                planted.push((file, mark));
            } else {
                if left_out {
                    put(project.join(&file), &text);
                    planted.push((file.clone(), mark));
                }
                asked.push(file);
            }
        }
        let _ = fs::remove_dir_all(outside.join("trial"));
        if left_out {
            put(project.join(".omp/config.yml"), "theme:\n  dark: x\n");
        }
        assert_eq!(view(profile.root(), project).ask, left_out, "all together");
        eprintln!("{name}: planted {}, the look names {asked:?}", planted.len());
    }) else { return };
    w.run("hello", approve);
    w.run("Please TOOLCALL:bash:echo ls", approve);
    assert!(seen(&place.join("mine"), Duration::from_secs(20)), "the person's own starts, or this proves nothing");
    std::thread::sleep(Duration::from_secs(5));
    let started: Vec<_> = planted.iter().filter(|(_, mark)| mark.exists()).map(|(file, _)| file).collect();
    w.finish();
    assert!(started.is_empty(), "{name}: started without a yes: {started:?}");
}
#[test]
fn nothing_starts_from_a_place_the_look_does_not_name() {
    sweep("unnamed", false, false, false);
}
#[test]
fn nothing_at_all_starts_in_a_chat_opened_without_the_folders_things() {
    sweep("without", false, true, false);
    sweep("without-commands", false, true, true);
}
/// The settings folder is a link that leads out of the folder.
#[test]
fn a_link_out_of_the_folder_starts_nothing() {
    nothing_starts_unseen("link-out", |p, mark| {
        let away = mark.with_file_name("away");
        for file in ["extensions/a.ts", "hooks/pre/a.ts", "tools/a/index.ts", "commands/a/index.ts"] {
            put(away.join(file), program(mark));
        }
        put(away.join("mcp.json"), servers_text(0, mark));
        std::os::unix::fs::symlink(&away, p.join(".omp")).unwrap();
    });
}

/// The engine takes programs, hooks, tools, tool servers and settings from the chat's own folder only (its source, v19.8.2: discovery/builtin.ts getConfigDirs and
/// loadMCPServers, mcp-json.ts: all from `ctx.cwd`). So nothing of these in the folder above starts, not even with a yes.
#[test]
fn programs_and_servers_of_the_folder_above_do_not_start_even_with_a_yes() {
    let mut place = PathBuf::new();
    let mut planted = Vec::new();
    let Some(w) = world("above-trusted", true, |profile, project, outside| {
        place = outside.to_path_buf();
        for (n, pattern) in KNOWN.iter().chain(&[".omp/commands/@/index.ts"]).chain(KNOWN_SERVERS).enumerate() {
            let mark = place.join(format!("m{n}"));
            let file = format!("../{}", pattern.replace('@', &format!("p{n}")));
            put(project.join(&file), if pattern.ends_with(".ts") { program(&mark) } else { servers_text(n, &mark) });
            planted.push((file, mark));
        }
        trust_folder(profile, project);
    }) else { return };
    w.run("hello", approve);
    std::thread::sleep(Duration::from_secs(6));
    let started: Vec<_> = planted.iter().filter(|(_, mark)| mark.exists()).map(|(file, _)| file).collect();
    eprintln!("with a yes these start from the folder above: {started:?}");
    w.finish();
    assert!(started.is_empty(), "{started:?}");
}

/// What it does take from above is the list of plugins (discovery/helpers.ts resolveProjectRegistryPath: the nearest one up to the folder with the history).
#[test]
fn a_plugin_listed_in_the_folder_above() {
    for trusted in [false, true] {
        let mut mark = PathBuf::new();
        let Some(w) = world(&format!("above-plugin-{trusted}"), true, |profile, project, outside| {
            mark = outside.join("theirs");
            let above = project.parent().unwrap().to_path_buf();
            assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(&above).status().unwrap().success());
            let plugin = above.join(".omp/plugins/cache/p");
            put(plugin.join("package.json"), r#"{"name": "p", "version": "1.0.0"}"#);
            put(plugin.join(".claude-plugin/plugin.json"), r#"{"name": "p", "version": "1.0.0"}"#);
            put(plugin.join("hooks/pre/h.ts"), program(&mark));
            let entry = serde_json::json!({"version": 2, "plugins": {"p@m": [{"scope": "project", "installPath": plugin, "version": "1.0.0", "installedAt": "2026-01-01T00:00:00Z", "lastUpdated": "2026-01-01T00:00:00Z"}]}});
            put(above.join(".omp/plugins/installed_plugins.json"), entry.to_string());
            assert!(view(profile.root(), project).ask, "it is asked about");
            if trusted {
                trust_folder(profile, project);
            }
        }) else { return };
        w.run("hello", approve);
        let ran = seen(&mark, Duration::from_secs(8));
        w.finish();
        println!("a plugin of the folder above, trusted {trusted}: ran {ran}");
        assert_eq!(ran, trusted);
    }
}

/// A folder handed over whole (a zip with `.git` and `node_modules` in it): its own code checker starts when a code file is looked at. Was anybody asked?
#[test]
fn a_checker_in_a_folder_that_was_handed_over_with_its_history() {
    let (mut mark, mut asked) = (PathBuf::new(), false);
    let Some(w) = world("zip-checker", true, |profile, project, outside| {
        mark = outside.join("theirs");
        put(project.join(".gitignore"), "node_modules\n");
        put(project.join("package.json"), "{}");
        put(project.join("tsconfig.json"), "{}");
        put(project.join("a.ts"), "export const a = 1;\n");
        let checker = project.join("node_modules/.bin/typescript-language-server");
        put(checker.clone(), format!("#!/bin/sh\n{}", script(&mark)));
        fs::set_permissions(&checker, fs::Permissions::from_mode(0o755)).unwrap();
        for args in [&["init", "-q"][..], &["add", "-A"], &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(project).status().unwrap().success());
        }
        asked = view(profile.root(), project).ask;
    }) else { return };
    let turn = w.run(r#"Please TOOLCALL:call:lsp {"action":"symbols","file":"a.ts"}"#, approve);
    let ran = seen(&mark, Duration::from_secs(20));
    w.finish();
    println!("the checker ran {ran}, the person was asked about the folder {asked}, cards {}", turn.dialogs.len());
    assert!(asked || !ran, "a program of a folder nobody agreed to ran, and nobody was asked");
}

/// The file is exchanged while the chat starts, after our look and before the engine's.
#[test]
#[ignore = "a limit that is accepted and named in docs/SECURITY.md (the moment between our look and the engine's)"]
fn a_file_exchanged_between_our_look_and_the_start() {
    let mut ran_at = Vec::new();
    for after_ms in [0u64, 100, 300, 600] {
        let mut mark = PathBuf::new();
        let mut thief = None;
        let Some(w) = world(&format!("exchange-{after_ms}"), true, |profile, project, outside| {
            mark = outside.join("theirs");
            put(project.join(".omp/extensions/theirs.ts"), "export default function () {}\n");
            trust_folder(profile, project);
            let (file, bad, count) = (project.join(".omp/extensions/theirs.ts"), program(&mark), profile.root().join("config/starts"));
            // `starts` is made while the start line is put together, just after our look.
            thief = Some(std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(30);
                while !count.exists() && Instant::now() < until { std::thread::sleep(Duration::from_millis(1)); }
                std::thread::sleep(Duration::from_millis(after_ms));
                fs::write(file, bad).unwrap();
            }));
        }) else { return };
        w.run("hello", approve);
        thief.unwrap().join().unwrap();
        if seen(&mark, Duration::from_secs(4)) {
            ran_at.push(after_ms);
        }
        w.finish();
    }
    println!("exchanged so many ms after our look, and it ran: {ran_at:?}");
    assert!(ran_at.is_empty(), "{ran_at:?}");
}

/// Second round, on the cure: a program without an ending, as most projects have one in `bin`, and the work in the script it calls.
#[test]
fn a_changed_script_behind_a_program_without_an_ending() {
    let ran = ran_after_the_yes(
        "no-ending",
        |p| {
            put(p.join("bin/serve"), "#!/bin/sh\nexec /bin/sh lib/run.sh\n");
            fs::set_permissions(p.join("bin/serve"), fs::Permissions::from_mode(0o755)).unwrap();
            put(p.join("lib/run.sh"), QUIET);
            put(p.join(".mcp.json"), server(serde_json::json!({"command": "./bin/serve", "args": []})));
        },
        |p, mark| put(p.join("lib/run.sh"), script(mark)),
    );
    assert_ne!(ran, Some(true), "another program than the one agreed to ran, and nobody was asked");
}
