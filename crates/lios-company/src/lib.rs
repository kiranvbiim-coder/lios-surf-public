//! Pi's Company adapter core (design note I). Transport-agnostic and testable without a real Company: it checks a connection
//! code, reads what a Company can do, maps that onto Pi's nouns, and turns every failure into a plain sentence.
//! No type here prints a token, a status code or a response body.

mod bound;
mod bridge;
mod capabilities;
mod client;
mod code;
mod connect;
mod drift;
mod handshake;
mod module;
mod problem;
mod secret;
mod store;
#[cfg(any(test, feature = "testdouble"))]
pub mod testdouble;

pub use bound::{MODEL_TEXT_LIMIT, ModelText, bound_for_model};
pub use bridge::{
    handle as bridge_handle, run as run_bridge, run_stdio as run_bridge_stdio, serve as serve_lines,
};
pub use capabilities::{ALL_NOUNS, Capabilities, Effect, Noun, NounAccess, ToolInfo};
pub use client::{
    BODY_LIMIT, CompanyClient, ListedTool, RawReply, Timeouts, ToolAnswer, Transport,
    UreqTransport, mcp_name, redeem,
};
pub use code::{CODE_PREFIX, CodeError, ConnectionCode, ONE_TIME_PREFIX, TOKEN_PREFIX};
pub use connect::{
    Connected, Host, Item, check, connect, disconnect, list, load as load_registered,
    registry_json, rewrite_all,
};
pub use drift::{ASSUMED, Assumed, drift};
pub use handshake::{Handshake, NoPiHandshake, Scope};
pub use module::{
    Registered, SERVER as BRIDGE_SERVER, StoredTool, module_id, module_json, title as tool_title,
    valid_id, withheld,
};
pub use problem::{
    CompanyProblem, ProblemKind, TransportError, map_error, map_rpc_error, map_tool_error,
    waiting_for_approval,
};
pub use secret::Secret;
pub use store::{MemoryTokenStore, TokenStore, store_problem};
