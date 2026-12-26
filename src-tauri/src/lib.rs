//! LiOS-Surf desktop shell: wires the typed IPC boundary to the engine host and stops the engine with the window.

mod accounts;
#[cfg(feature = "test-bridge")]
mod bridge;
mod invite_link;
mod app_suite;
mod app_update;
mod crash_mark;
mod about;
mod background;
mod chat_controls;
mod company;
mod files;
mod examples;
mod inside;
pub use inside::{READ_FILE, read_file};
mod open_file;
mod other_settings;
mod gitops;
mod gitremote;
mod library;
mod library_ui;
mod helper_definitions;
mod history;
mod ipc;
mod jobs;
mod links;
mod microphone;
mod modules;
mod notices;
mod panels;
mod projects;
mod settings;
mod signin;
mod ssh_hosts;
mod setup_check;
mod state;
mod suite_secrets;
mod support_bundle;
mod team;
mod team_part;
mod trash;
mod print_page;
mod run_time;
mod usage_caps;
mod user_mcp;
mod backup;
mod board;
mod watch;
mod calendar;
mod listen;
mod mail;
mod words;
// Office: its own block.
mod office;
mod slides;
pub mod window_chrome;

use tauri::{Manager, WindowEvent};

/// When this run of the app began, for the times in the log.
static LAUNCHED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

pub(crate) fn since_launch() -> u128 {
    LAUNCHED.get_or_init(std::time::Instant::now).elapsed().as_millis()
}

pub fn run() {
    since_launch();
    // The engine starts this same binary as a Company's tool server; that run never opens a window.
    if let Some(code) = company::bridge_exit_code() {
        std::process::exit(code);
    }
    // The key of the host's licence record lives in the computer's password store (release builds). A development build keeps it in a
    // file next to the record instead, so rebuilding does not ask for the store's permission each time.
    #[cfg(not(debug_assertions))]
    lios_engine::licence_record::use_host_key_store(Box::new(lios_engine::secrets_os::OsStore));
    window_chrome::plugins(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(invite_link::Waiting::default())
        .register_asynchronous_uri_scheme_protocol("suite", panels::protocol)
        .register_uri_scheme_protocol(print_page::SCHEME, print_page::protocol)
        .manage(state::AppState::default())
        .manage(lios_engine::signin::Flow::default())
        .manage(team_part::TeamPart::default())
        .manage(background::Background::default())
        .manage(run_time::RunTime::default())
        .manage(print_page::Page::default())
        .on_menu_event(|app, event| background::on_menu(app, event.id().as_ref()))
        .setup(|app| {
            if let Ok(engine) = state::engine_binary() {
                lios_engine::suite_app::set_runtime(engine);
            }
            app_suite::clear_shown(app.handle());
            invite_link::listen(app.handle());
            notices::listen(app.handle());
            jobs::end_cut_off(app.handle());
            #[cfg(target_os = "macos")]
            app.set_menu(background::menu(app.handle())?)?;
            window_chrome::at_start(app);
            #[cfg(feature = "test-bridge")]
            {
                app.manage(bridge::Pending::default());
                bridge::start(app.handle())?;
            }
            // The engine file is read in full once per run (about 300 MB): now, so that the first chat does not wait for all of it.
            std::thread::spawn(|| {
                if let Ok(binary) = state::engine_binary() {
                    // ignored: the first chat checks it again and refuses it in words
                    let _ = lios_engine::EnginePin::for_host().and_then(|pin| pin.verify(&binary));
                }
            });
            // Asked once per run and a second or two long: beside the rest, not before the first chat.
            std::thread::spawn(lios_engine::login_shell_path);
            // Anything left half-installed or half-downloaded by a crash or a closed window is removed.
            modules::clean_at_start(app.handle());
            company::refresh_at_start(app.handle());
            library::mount_at_start(app.handle());
            team_part::at_start(app.handle());
            app_update::plugin(app.handle())?;
            if let Ok(dir) = app.path().app_local_data_dir() {
                crash_mark::at_start(&dir);
                let log_dir = dir.clone();
                lios_engine::dialog_audit::set_sink(move |line| lios_engine::support::note(&log_dir, line));
                lios_engine::support::note(&dir, &format!("LiOS-Surf {} (build {}) started.", app.package_info().version, about::build().unwrap_or("development")));
                // Before any engine starts, and before the window asks for the list.
                if let (Ok(profile), Ok(projects)) = (lios_engine::Profile::create(&dir.join("profile")), projects::load(&dir)) {
                    let folders: Vec<_> = projects.iter().map(|p| (std::path::PathBuf::from(&p.path), profile.sessions_dir().join(&p.id))).collect();
                    lios_engine::session_ops::clear_broken_deletes(&profile.sessions_dir());
                    let came = lios_engine::bring_home(&profile, &folders);
                    if came > 0 {
                        lios_engine::support::note(&dir, &format!("chats brought to their folder: {came}"));
                    }
                }
                // A demo build makes a model of its own for each chat, so there it waits for the window.
                #[cfg(not(feature = "fixture"))]
                if let Ok(binary) = state::engine_binary() {
                    let (state, handle) = (app.state::<state::AppState>(), app.handle().clone());
                    // The lines of the chat are read for the screen before its engine has said which Suites are on.
                    if let Ok(profile) = lios_engine::Profile::create(&dir.join("profile")) {
                        state.permissions.set_governance(profile.governance());
                    }
                    let data_dir = dir.clone();
                    state.start_first(&dir, move |project, chat, cancelled| handle.state::<state::AppState>().ready_for(&data_dir, project, chat, binary, cancelled));
                }
                lios_engine::support::note(&dir, &format!("window can be drawn {} ms after the start", since_launch()));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(feature = "test-bridge")]
            bridge::bridge_result,
            ipc::open_link,
            about::about_info,
            about::saves_battery,
            library_ui::library_view, library_ui::library_switch, library_ui::library_list_other_apps, library_ui::library_forget, library_ui::library_outside_search, library_ui::library_outside_add, library_ui::library_outside_allow, library_ui::library_outside_remove,
            setup_check::check_my_setup,
            about::read_legal_notices,
            chat_controls::get_chat_controls,
            support_bundle::make_support_bundle,
            crash_mark::last_close_failed,
            app_update::updates_set_up,
            app_update::check_update,
            app_update::fetch_update,
            app_update::install_update,
            chat_controls::get_developer_access,
            chat_controls::set_developer_mode,
            company::connect_company,
            company::list_company,
            company::check_company,
            company::disconnect_company,
            modules::modules_waiting,
            modules::list_modules,
            modules::install_module,
            modules::prepare_module_zip,
            modules::finish_module_install,
            modules::cancel_module_install,
            modules::get_registry_settings,
            modules::set_registry_settings,
            modules::can_undo_change,
            modules::undo_last_change,
            modules::can_undo_file_change,
            modules::undo_file_change,
            modules::get_autonomy,
            modules::get_autonomy_label,
            modules::set_autonomy,
            modules::get_ai_paused,
            modules::set_ai_paused,
            modules::import_licence,
            modules::verify_module_files,
            modules::module_activity,
            modules::set_module_enabled,
            modules::suite_provider_conflict,
            modules::use_suite_instead,
            modules::remove_suite,
            modules::list_available_suites,
            modules::add_suite,
            modules::cancel_add,
            modules::update_suite,
            app_suite::app_hand,
            app_suite::app_link,
            panels::list_panels,
            panels::panel_call,
            panels::finance_call,
            modules::export_module_data,
            backup::make_backup,
            backup::restore_backup,
            backup::restart_app,
            backup::keep_copies,
            mail::mail_state,
            mail::mail_connect,
            mail::mail_remove,
            mail::mail_list,
            mail::mail_read,
            mail::mail_send,
            mail::mail_blocked,
            mail::mail_waiting,
            calendar::calendar_set,
            calendar::calendar_remove,
            calendar::calendar_read,
            listen::listen_start,
            listen::listen_stop,
            listen::listen_more,
            listen::listen_alive,
            listen::listen_state,
            listen::listen_delete,
            listen::listen_play,
            words::words_ways,
            words::words_get,
            words::words_make,
            words::words_read,
            words::words_stop,
            invite_link::take_invite_link,
            modules::rollback_module,
            modules::check_module_servers,
            suite_secrets::suite_secret_status,
            suite_secrets::suite_secret_set,
            suite_secrets::suite_secret_clear,
            user_mcp::mcp_status,
            user_mcp::mcp_add_program,
            user_mcp::mcp_keys,
            user_mcp::mcp_key_set,
            user_mcp::mcp_key_clear,
            ipc::request_microphone,
            ipc::open_microphone_settings,
            ipc::search_files,
            ipc::search_inside,
            team::set_team_mode,
            team_part::team_part_here, team_part::team_part_open, team_part::team_part_ask, team_part::team_part_typed, team_part::team_part_again, team_part::team_part_rescue_save, team_part::team_part_rescue_qr, team_part::team_part_print, team_part::team_part_close,
            history::history_view,
            history::history_go_back,
            history::history_compare,
            ipc::git_status,
            ipc::git_diff,
            ipc::git_stage,
            ipc::git_unstage,
            ipc::git_discard,
            ipc::git_commit,
            ipc::git_elsewhere,
            ipc::git_look,
            ipc::git_get,
            ipc::git_send,
            ipc::git_branch,
            ipc::browser_status,
            ipc::browser_connect,
            ipc::browser_disconnect,
            ipc::browser_hide_bar,
            ipc::start_conversation,
            ipc::send_prompt,
            ipc::send_with_its_key,
            ipc::keys_left_out,
            ipc::stop_conversation,
            ipc::demo_prompt,
            ipc::demo_settings,
            ipc::demo_stop,
            ipc::last_view,
            ipc::list_projects,
            ipc::add_project,
            ipc::remove_project,
            ipc::list_project_sessions,
            ipc::mcp_servers,
            ipc::own_skills,
            ipc::skill_add,
            ipc::skill_remove,
            ipc::mcp_add,
            ipc::mcp_set_enabled,
            ipc::mcp_remove,
            ipc::rename_session,
            ipc::delete_session,
            ipc::pin_session,
            ipc::export_session_html,
            ipc::read_chat,
            ipc::read_chat_end,
            ipc::list_files,
            ipc::search_project_sessions,
            ipc::search_all_sessions,
            ipc::preview_file,
            ipc::first_page,
            ipc::open_project_file,
            ipc::reveal_project_file,
            ipc::step_picture,
            ipc::project_media_info,
            ipc::project_video,
            ipc::abort_prompt,
            ipc::pause_repeating,
            ipc::answer_dialog,
            ipc::screen_answer,
            ipc::screens_asking,
            jobs::stop_repeating,
            // Numbers used from sheets (src/office/link).
            links::office_links,
            links::keep_office_links,
            // Saved jobs (src/jobs).
            jobs::saved_jobs,
            jobs::save_job,
            jobs::mark_job_run,
            jobs::delete_job,
            jobs::mark_job_timed,
            jobs::mark_job_missed,
            jobs::job_runs,
            jobs::night_stop,
            jobs::set_night_stop,
            signin::account_cards,
            signin::account_login,
            signin::account_cancel,
            signin::account_paste,
            signin::model_fallback,
            signin::model_error_is_unavailable,
            ipc::account_logout,
            ipc::account_list,
            accounts::account_usage,
            accounts::picture_providers,
            accounts::account_resets,
            accounts::account_use_reset,
            accounts::account_kept,
            accounts::account_keep,
            signin::signin_terms,
            signin::signin_agree,
            signin::signin_switch,
            accounts::account_moved,
            ipc::list_models,
            ipc::look_for_models,
            ipc::set_plan_first,
            ipc::valuation_run,
            ipc::copy_beside,
            ipc::get_plan_first,
            ipc::queue_message,
            ipc::list_commands,
            ipc::loaded_report,
            ipc::outside_texts,
            ipc::switch_outside_text,
            ipc::needs_model,
            ipc::session_view,
            ipc::set_thinking_level,
            ipc::account_name,
            ipc::set_permission_mode,
            ipc::end_talk,
            ipc::get_permission_mode,
            ipc::set_fast_mode,
            ipc::set_slow_mode,
            ipc::compact_now,
            #[cfg(feature = "support-terminal")]
            ipc::terminal_open,
            #[cfg(feature = "support-terminal")]
            ipc::terminal_write,
            #[cfg(feature = "support-terminal")]
            ipc::terminal_resize,
            #[cfg(feature = "support-terminal")]
            ipc::terminal_close,
            ipc::engine_command,
            ipc::browser_is_here,
            ipc::engine_command_names,
            ipc::may_learn,
            ipc::suggest_next,
            ipc::example_folder,
            ipc::stop_tool,
            ipc::remove_tool,
            ipc::fork_chat,
            ipc::session_option,
            ipc::abort_retry,
            ipc::model_answers,
            ipc::abort_command,
            ipc::last_reply,
            ipc::session_stats,
            usage_caps::get_usage_limit,
            usage_caps::set_usage_limit,
            usage_caps::raise_usage_limit,
            ipc::clear_context,
            ipc::list_subagents,
            ipc::cancel_subagent,
            ipc::stop_helper,
            ipc::helper_chat,
            ipc::end_command,
            ipc::watch_command,
            ipc::watch_helper,
            ipc::stop_all_helpers,
            ipc::goal_op,
            ipc::task_list,
            ipc::usage_days,
            ipc::memory_list,
            ipc::change_memory,
            ipc::other_programs,
            ipc::other_chats,
            ipc::bring_chat,
            ipc::move_chat,
            ipc::print_chat,
            ipc::git_programs,
            ipc::allow_git_programs,
            ipc::setting_defs,
            ipc::setting_overrides,
            ipc::change_setting,
            #[cfg(feature = "support-terminal")]
            ipc::open_in_terminal,
            ipc::choose_model,
            ipc::get_settings,
            ipc::save_settings,
            ipc::clear_api_key,
            ipc::ack_events,
            ipc::chats_at_work,
            ipc::memory_now,
            board::board_list,
            board::board_write,
            board::board_versions,
            board::board_version,
            board::board_remove,
            board::board_source,
            board::board_web,
            watch::watch_state,
            watch::watch_key,
            watch::watch_add,
            watch::watch_remove,
            watch::watch_refresh,
            board::board_changed,
            board::board_sheets,
            board::board_found,
            ipc::bring_front,
            ipc::let_go,
            ipc::tab_chats,
            ipc::folder_settings,
            ipc::choose_folder_settings,
            ipc::load_history,
            background::quit_now,
            background::quit_not,
            other_settings::other_settings_programs,
            other_settings::other_settings,
            other_settings::bring_setting,
            helper_definitions::own_helpers,
            helper_definitions::save_own_helper,
            helper_definitions::remove_own_helper,
            ssh_hosts::ssh_hosts,
            // Office: its own block.
            office::office_pick,
            office::office_place,
            office::office_read,
            office::office_write,
            office::office_print,
            office::office_in_folder,
            office::office_draft_write,
            office::office_draft_list,
            office::office_draft_read,
            office::office_draft_remove,
            slides::slides_in_folder,
            notices::notice_show,
            notices::notice_state,
            notices::notice_clear
        ])
        .on_window_event(|window, event| {
            background::on_event(window, event);
            if let WindowEvent::Destroyed = event {
                // The engine must never outlive its window.
                let state = window.state::<state::AppState>();
                #[cfg(feature = "support-terminal")]
                state.close_terminal();
                window.state::<team_part::TeamPart>().let_go();
                state.quit();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building LiOS-Surf")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
                background::open(app); // the Dock
            }
            if let tauri::RunEvent::Exit = event {
                #[cfg(feature = "support-terminal")]
                app.state::<state::AppState>().close_terminal();
                app.state::<team_part::TeamPart>().let_go();
                app.state::<state::AppState>().quit();
                words::words_stop();
                lios_engine::suite_app::keep_only(&[]);
                app.state::<team_part::TeamPart>().quit();
                if let Some(home) = lios_engine::home_dir() {
                    lios_engine::let_daemon_go(&home);
                }
                crash_mark::ended(app);
            }
        });
}
