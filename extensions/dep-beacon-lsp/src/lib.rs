mod server;

use std::env;

use server::SERVER_PATH;

use zed_extension_api::{self as zed, LanguageServerId, Result};

struct DepBeaconExtension;

impl DepBeaconExtension {
    fn configured_command(settings: zed::settings::CommandSettings) -> Option<zed::Command> {
        let path = settings.path.filter(|path| !path.trim().is_empty())?;

        Some(zed::Command {
            command: path,
            args: settings.arguments.unwrap_or_else(|| vec!["--stdio".into()]),
            env: settings.env.unwrap_or_default().into_iter().collect(),
        })
    }

    fn server_script_path(language_server_id: Option<&LanguageServerId>) -> Result<String> {
        server::ensure_installed(language_server_id)?;

        Ok(env::current_dir()
            .map_err(|error| format!("failed to resolve the extension work directory: {error}"))?
            .join(SERVER_PATH)
            .to_string_lossy()
            .into_owned())
    }
}

impl zed::Extension for DepBeaconExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        let binary = zed::settings::LspSettings::for_worktree("dep-beacon", worktree)
            .ok()
            .and_then(|settings| settings.binary);

        if let Some(command) = binary.and_then(Self::configured_command) {
            return Ok(command);
        }

        let server_path = Self::server_script_path(Some(language_server_id))?;

        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![server_path, "--stdio".into()],
            env: Vec::new(),
        })
    }

    fn context_server_command(
        &mut self,
        _context_server_id: &zed::ContextServerId,
        project: &zed::Project,
    ) -> Result<zed::Command> {
        if project.worktree_ids().is_empty() {
            return Err("Open a local project folder to review dependencies.".into());
        }

        // Zed launches local stdio servers in the project directory. The extension
        // itself only sees worktree IDs and runs in its own installation directory.
        let server_path = Self::server_script_path(None)?;
        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![server_path, "--mcp".into(), "--zed-worktree".into()],
            env: Vec::new(),
        })
    }

    fn language_server_workspace_configuration(
        &mut self,
        _language_server_id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<Option<zed::serde_json::Value>> {
        let settings = zed::settings::LspSettings::for_worktree("dep-beacon", worktree)
            .ok()
            .and_then(|settings| settings.settings)
            .unwrap_or_else(|| zed::serde_json::json!({}));

        Ok(Some(zed::serde_json::json!({ "depBeacon": settings })))
    }
}

zed::register_extension!(DepBeaconExtension);

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn configured_binary_preserves_arguments_and_environment() {
        let command = DepBeaconExtension::configured_command(zed::settings::CommandSettings {
            path: Some("/usr/bin/node".into()),
            arguments: Some(vec!["/tmp/server.cjs".into(), "--stdio".into()]),
            env: Some(HashMap::from([("TEST_MODE".into(), "true".into())])),
        })
        .expect("configured binary should create a command");

        assert_eq!(command.command, "/usr/bin/node");
        assert_eq!(command.args, vec!["/tmp/server.cjs", "--stdio"]);
        assert_eq!(command.env, vec![("TEST_MODE".into(), "true".into())]);
    }

    #[test]
    fn configured_binary_defaults_to_stdio_and_ignores_empty_paths() {
        let command = DepBeaconExtension::configured_command(zed::settings::CommandSettings {
            path: Some("/tmp/dep-beacon-lsp".into()),
            arguments: None,
            env: None,
        })
        .expect("configured binary should create a command");

        assert_eq!(command.args, vec!["--stdio"]);
        assert!(command.env.is_empty());

        for path in [None, Some(" ".into())] {
            assert!(
                DepBeaconExtension::configured_command(zed::settings::CommandSettings {
                    path,
                    arguments: None,
                    env: None,
                })
                .is_none()
            );
        }
    }
}
