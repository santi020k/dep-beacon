// Used only by build:zed:dev. Keep the unpublished CLI inside Zed's work directory.
use std::fs;
use zed_extension_api::{LanguageServerId, Result};

pub const SERVER_PATH: &str = "dep-beacon-dev.cjs";
const BUNDLE: &[u8] = include_bytes!("../server.cjs");

pub fn ensure_installed(_language_server_id: Option<&LanguageServerId>) -> Result<()> {
    if !fs::read(SERVER_PATH).is_ok_and(|installed| installed == BUNDLE) {
        fs::write(SERVER_PATH, BUNDLE)
            .map_err(|error| format!("Could not install the development server: {error}"))?;
    }
    Ok(())
}
