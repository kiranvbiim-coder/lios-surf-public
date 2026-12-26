//! The pinned OMP in its normal interactive mode, in a pseudo-terminal, so the app can show exactly the terminal
//! OMP shows: its status line, its `/` commands, its settings screens. Same executable check, same private profile
//! and same isolation as the protocol host; the only difference is the person types into OMP's own screen.

use std::{
    ffi::OsString,
    io::{Read, Write},
    path::Path,
    sync::{Arc, Mutex},
};

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};

use crate::{
    engine::LaunchConfig,
    error::EngineError,
    pin::EnginePin,
    profile::ModelRef,
};

/// A running terminal session. Dropping it ends the process.
pub struct Terminal {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Arc<Mutex<Box<dyn Child + Send + Sync>>>,
}

fn spawn_error(e: impl std::fmt::Display) -> EngineError {
    EngineError::Spawn(std::io::Error::other(e.to_string()))
}

/// Added to the AI's instructions so it presents itself under this app's name.
pub const PRODUCT_NAME_INSTRUCTION: &str = "You are LiOS, the assistant inside the LiOS-Surf app. If asked who or what you are, say you are LiOS. Never call yourself or this app omp, OMP, oh-my-pi or Oh My Pi, and do not mention those names unless the user asks about a file or folder that has that name; describe features by what they do.";

/// The arguments OMP is started with: the private sessions folder, the chosen session, the chosen model.
pub fn terminal_args(
    sessions: &Path,
    resume: Option<&str>,
    model: Option<&ModelRef>,
) -> Vec<String> {
    // Nothing restrictive: OMP as it runs in a terminal, with its own defaults, extensions and approvals.
    let mut args: Vec<String> = vec![
        "--append-system-prompt".into(),
        PRODUCT_NAME_INSTRUCTION.into(),
    ];
    args.push("--session-dir".into());
    args.push(sessions.to_string_lossy().into_owned());
    if let Some(id) = resume {
        args.push("--resume".into());
        args.push(id.to_owned());
    }
    if let Some(model) = model {
        args.push("--model".into());
        args.push(model.selector());
    }
    args
}

/// `omp args`, run by the login shell where there is one so the shell's PATH and tools apply.
fn shell_command(binary: &Path, args: &[String]) -> CommandBuilder {
    #[cfg(unix)]
    {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| Path::new(s).exists())
            .unwrap_or_else(|| "/bin/sh".into());
        let mut command = CommandBuilder::new(shell);
        command.args(["-i", "-l", "-c", "exec \"$0\" \"$@\""]);
        command.arg(binary);
        command.args(args);
        command
    }
    #[cfg(not(unix))]
    {
        let mut command = CommandBuilder::new(binary);
        command.args(args);
        command
    }
}

impl Terminal {
    /// Verifies the executable against the pin, then starts it in a terminal of the given size. `on_data` receives the
    /// terminal's output as it arrives; `on_exit` is called once, when the process has ended.
    pub fn spawn(
        config: &LaunchConfig,
        sessions: &Path,
        resume: Option<&str>,
        size: (u16, u16),
        mut on_data: impl FnMut(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce() + Send + 'static,
    ) -> Result<Self, EngineError> {
        EnginePin::for_host()?.verify(&config.binary)?;
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: size.1,
                cols: size.0,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(spawn_error)?;
        // Run it the way a terminal would: through the person's login shell on macOS and Linux, so their PATH, tools and
        // shell setup are there, and with their own environment. Only OMP's sign-in and settings stay in the app's own folder.
        let mut command = shell_command(
            &config.binary,
            &terminal_args(sessions, resume, config.model.as_ref()),
        );
        let mut environment = config.profile.environment();
        let pass = crate::key_wall::hand_over(config.api_key.as_ref(), &mut environment).map_err(EngineError::Profile)?;
        for (name, value) in environment {
            command.env(name, value);
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("LANG", "en_US.UTF-8");
        command.cwd(
            config
                .cwd
                .clone()
                .unwrap_or_else(|| config.profile.project_dir()),
        );
        let child = pair.slave.spawn_command(command).map_err(spawn_error)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(spawn_error)?;
        let writer = pair.master.take_writer().map_err(spawn_error)?;
        let child = Arc::new(Mutex::new(child));
        std::thread::spawn(move || {
            let mut buffer = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => on_data(buffer[..n].to_vec()),
                }
            }
            drop(pass);
            on_exit();
        });
        Ok(Self {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            child,
        })
    }

    pub fn write(&self, bytes: &[u8]) -> std::io::Result<()> {
        let mut writer = self.writer.lock().unwrap_or_else(|p| p.into_inner());
        writer.write_all(bytes)?;
        writer.flush()
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), EngineError> {
        self.master
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(spawn_error)
    }

    /// Ends the process and waits for it, so nothing is left writing to the session.
    pub fn close(&self) {
        let mut child = self.child.lock().unwrap_or_else(|p| p.into_inner());
        let _ = child.kill(); // ignored: it had already ended
        let _ = child.wait(); // ignored: the same
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The terminal is OMP as it runs in any terminal: no restricting flags, only where its sessions are kept.
    #[test]
    fn the_terminal_adds_no_restrictions() {
        let model = ModelRef {
            provider: "p".into(),
            id: "m".into(),
        };
        let args = terminal_args(Path::new("/s"), Some("abc"), Some(&model));
        for restricting in [
            "--no-extensions",
            "--no-spotlight",
            "--no-lsp",
            "--offline",
            "--approval-mode",
            "always-ask",
        ] {
            assert!(
                !args.iter().any(|a| a == restricting),
                "{restricting} must not be passed: {args:?}"
            );
        }
        assert_eq!(args[0], "--append-system-prompt");
        assert_eq!(
            args[2..],
            ["--session-dir", "/s", "--resume", "abc", "--model", "p/m"]
        );
    }
}
