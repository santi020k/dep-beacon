use std::fs;

use zed_extension_api::{self as zed, LanguageServerId, Result};

const PACKAGE_NAME: &str = "@santi020k/dep-beacon-lsp";
const PACKAGE_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const SERVER_PATH: &str = "node_modules/@santi020k/dep-beacon-lsp/dist/server.cjs";

fn server_exists() -> bool {
    fs::metadata(SERVER_PATH).is_ok_and(|metadata| metadata.is_file())
}

pub fn ensure_installed(language_server_id: Option<&LanguageServerId>) -> Result<()> {
    // Both entry points need the same CLI. A cached install also works offline.
    if !server_exists()
        || zed::npm_package_installed_version(PACKAGE_NAME)?.as_deref() != Some(PACKAGE_VERSION)
    {
        if let Some(id) = language_server_id {
            zed::set_language_server_installation_status(
                id,
                &zed::LanguageServerInstallationStatus::Downloading,
            );
        }
        zed::npm_install_package(PACKAGE_NAME, PACKAGE_VERSION)?;
    }

    if !server_exists() {
        return Err(format!(
            "installed package '{PACKAGE_NAME}' did not contain expected path '{SERVER_PATH}'"
        ));
    }

    Ok(())
}
