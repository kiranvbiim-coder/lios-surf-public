//! The real Company bridge (`lios_company::run_bridge_stdio` code path, same arguments as the app's hidden `company-bridge` mode)
//! with the token read from a file next to the registry instead of the computer's password store. Tests only; never shipped.
//! Usage: `company-bridge-test company-bridge <id> <registry folder>`; the tokens are in `<registry folder>/../tokens`.

use lios_company::testdouble::FileTokenStore;

fn main() {
    let args: Vec<String> = std::env::args().skip(2).collect();
    let Some(registry) = args.get(1) else {
        std::process::exit(2)
    };
    let store = FileTokenStore {
        dir: std::path::Path::new(registry).join("../tokens"),
    };
    std::process::exit(lios_company::run_bridge_stdio(&args, &store));
}
