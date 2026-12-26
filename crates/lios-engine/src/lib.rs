//! Launches and supervises the pinned stock OMP engine for LiOS-Surf.
//!
//! One [`EngineProcess`] owns one `omp --mode rpc-ui` child. The host verifies the executable against
//! `engineering/engine.lock.json`, gives it an isolated profile and allowlisted environment, requires protocol v2,
//! cancels any dialog nobody can answer, and tears the process group down if its owner goes away.

pub mod accounts;
pub mod signins;
mod approval;
mod auto_name;
pub mod file_change;
mod file_gate;
mod first_word;
mod payers;
pub mod asks_outside;
pub mod plan_first;
pub mod folder_trust;
pub mod outside_texts;
pub mod git_programs;
pub mod group;
mod helper_watch;
pub mod form_mask;
pub mod audit;
pub mod capabilities;
pub mod calendar;
mod config;
pub mod data;
pub mod doctor;
pub mod exposure;
mod engine;
pub mod screens;
pub mod shared_ai;
pub mod suite_app;
pub mod suite_call;
pub mod web;
pub mod pictures;
mod daemon;
pub mod dialog_audit;
mod error;
pub mod key_wall;
mod last_resort;
mod launch;
pub mod govern;
pub mod lifecycle;
pub mod modules;
pub mod natives;
mod pin;
mod profile;
pub mod pty;
mod queue;
pub mod raw;
pub mod reach;
pub mod redact;
pub mod support;
pub mod secrets;
#[cfg(feature = "os-keychain")]
pub mod secrets_os;
mod busy_files;
pub mod chat_policy;
mod chat_spend;
pub mod usage_caps;
pub mod unwaited;
pub mod user_mcp;
pub mod default_model;
pub mod session_ops;
pub mod skills_own;
pub mod valuation;
pub mod mcp_servers;
pub mod session_html;
pub mod display_path;
pub mod signin;
mod projector;
mod engine_notes;
pub mod event_places;
#[cfg(feature = "unverified-engine")]
pub mod record;
#[cfg(feature = "unverified-engine")]
pub mod replay;
mod helpers;
mod team;
mod plan;
mod usage_days;
mod engine_job;
mod memories;
pub use memories::{CHECKED as MEMORY_CHECKED, Memory, MemoryChange, change_memory, memories};
mod other_chats;
mod chat_folder;
pub use other_chats::{OtherChat, bring_chat, other_chats, other_programs};
pub mod other_settings;
pub mod helper_definitions;
pub use usage_days::{UsedOnDay, usage_days};
pub use plan::{Change, Tick};
pub use ui_event::{BtwTurnView, BtwView, GoalView, HelperStep, HelperView, PlanStep, PlanView};
pub use team::{TEAM_CEILING, TeamMode};
pub use ui_event::TeamHelper;
pub use helpers::{REASON_LICENCE, REASON_PAUSED, REASON_PERSON};
pub mod project_path;
pub mod mail;
pub mod mask_stream;
pub mod mask_unit;
pub mod mask_value;
pub mod foreground;
pub mod library;
pub mod history;
pub mod library_screen;
pub mod relay;
pub mod report;
pub mod saved_chat;
mod sessions;
pub mod answer_source;
pub mod sources;
pub mod suite_hints;
pub mod licence_record;
pub mod signing;
pub mod safe_file;
pub mod saved_jobs;
mod tool_gate;
mod tool_view;
pub mod turn_end;
mod typed_command;
mod ui_event;
pub mod video_tool;
mod watcher;

pub use approval::{Decision, PermissionMode, Permissions, decide_for};
pub use config::{Catalog, ConfigStore, NO_SAFE_PLACE, SettingDef, catalog};
pub use engine::{Announced, HOLDS_A_KEY, LEAST_CONTEXT, TOO_SMALL, too_small, Attachment, CommandChoice, Ended, EngineHandle, EngineProcess, HelperChat, HistoryEntry, LaunchConfig,
    Leash, LoginProviderInfo, ModelChoice, Press, PromptOutcome, SessionInfo, ShutdownReport, SignedIn, StartInfo, Started,
};
#[cfg(feature = "unverified-engine")]
pub use engine::PumpHold;
pub use engine::{CHAT_IS_HELD, CHAT_STAYS_HELD, LONG_COMMAND_TIMEOUT, SESSION_IN_USE_AFTER_RECOVERY, SESSION_IN_USE_WAIT, TURN_TIMEOUT, is_session_in_use};
pub use daemon::{end_stale_daemon, home_dir, let_daemon_go};
pub use error::EngineError;
pub use omp_rpc::GoalOp;
pub use last_resort::{ENDED as PROGRAM_ENDED, ENDED_AT_LIMIT as PROGRAM_ENDED_AT_LIMIT};
pub use launch::RefusedDialog;
pub use pin::{EnginePin, host_target};
pub use profile::{EndpointConfig, ModelRef, Profile, Secret, login_shell_path};
pub use queue::{
    DEFAULT_TEXT_CAP_BYTES, Delivery, EventReceiver, EventSender, Sequenced, event_channel,
};
pub use sessions::{
    SearchHit, SessionSummary, export_masked_transcripts, is_raw_transcript, list_sessions, masked_transcript, search_sessions,
    without_reminders,
};
pub use chat_folder::bring_home;
pub use projector::Projector;
pub use ui_event::{AskAnswerIn, Dialog, DialogAnswer, ToolImage, UiEvent};
