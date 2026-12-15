<p align="center">
  <a href="https://beacon.santi020k.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Dep Beacon — Every dependency. A clearer signal." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Zed extension</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="../../README.md"><img src="https://img.shields.io/badge/source-Package-393cdf?style=flat-square" alt="Source: Package"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="#resources">Resources</a>
</p>

<details>
<summary>On this page</summary>

- [Required version](#required-version)
- [Development](#development)
- [Install as a development extension](#install-as-a-development-extension)
- [Zed UI](#zed-ui)
- [Zed Agent](#zed-agent)
- [Settings](#settings)
- [Publishing](#publishing)
- [License](#license)
- [Resources](#resources)

</details>

This directory contains the thin Rust/WASM adapter that connects Zed to `@santi020k/dep-beacon-lsp`. The language server provides dependency status hints, an actionable diagnostics dashboard, npm links, update quick fixes, pnpm catalog awareness, and OSV vulnerability signals.

The Node language-server source and npm package are maintained separately in [`packages/dep-beacon-lsp`](../../packages/dep-beacon-lsp).

## Required version

Diagnostics and bulk updates require both the Zed extension and `@santi020k/dep-beacon-lsp` `0.0.3` or newer.
This adapter pins its managed npm package to the exact adapter version.

Version `0.0.3` is the first release with:

- default-visible update and security diagnostics;
- individual and manifest-wide update actions;
- optional inline status hints;
- clear handling when a range resolves beyond npm's `latest` tag;
- suppression of no-op and unrelated update actions.

## Development

From the repository root, build and validate the language server:

```sh
pnpm --filter @santi020k/dep-beacon-core build
pnpm --filter @santi020k/dep-beacon-lsp build
pnpm --filter @santi020k/dep-beacon-lsp typecheck
pnpm --filter @santi020k/dep-beacon-lsp test
pnpm --filter @santi020k/dep-beacon-lsp validate:extension
```

Compile the adapter directly with:

```sh
cargo check \
  --manifest-path extensions/dep-beacon-lsp/Cargo.toml \
  --target wasm32-wasip2
```

## Install as a development extension

1. [Install Rust with rustup](https://zed.dev/docs/extensions/developing-extensions#developing-an-extension-locally).
   Zed can then install the `wasm32-wasip2` target automatically.
2. Run `pnpm install` and `pnpm run build:zed:dev` from the repository root.
3. In Zed, run `zed: install dev extension` and select `dist/zed-extension`.
   This replaces any installed registry version.

This build includes the local Node server for both editor features and Zed Agent.
Remove any previous manual Dep Beacon MCP entry to avoid running two servers.
To test a different language server for editor features only, you can override
the binary in Zed's project or user settings.

```json
{
  "lsp": {
    "dep-beacon": {
      "binary": {
        "path": "/absolute/path/to/node",
        "arguments": ["/absolute/path/to/dep-beacon/packages/dep-beacon-lsp/dist/server.cjs", "--stdio"]
      }
    }
  }
}
```

Run `editor: restart language server` after changing the command. Remove the explicit
binary configuration to return to the extension’s default server.

## Zed UI

No Zed settings are required. Open `package.json` or `pnpm-workspace.yaml` and Dep Beacon automatically reports:

- available updates as warnings;
- critical and high security issues as errors;
- other security issues as warnings;
- invalid ranges and missing packages as errors.

Click Zed's error and warning indicator or run `diagnostics: deploy` (`cmd-shift-m` on macOS, `ctrl-shift-m` on Linux and Windows) to open the dependency dashboard. It collects actionable dependencies from open manifests in one editable multi-buffer.

Place the cursor on an actionable dependency and use `cmd-.` on macOS (`ctrl-.` on Linux and Windows) to:

- apply its patch, minor, major, or latest update;
- update every compatible dependency in the manifest;
- update every dependency in the manifest to latest.

Bulk actions appear only when the selected dependency has an applicable manifest edit. “Compatible” selects the highest patch or minor target without crossing a major version; “latest” may include breaking major updates.

For `catalog:` and named `catalog:<name>` references, actions update the owning entry in `pnpm-workspace.yaml` rather than replacing the reference in `package.json`.

Hover a dependency to see the highest version accepted by its range, npm's `latest` tag, available targets, and security details.

If npm publishes a newer version under another tag such as `next`, the existing range may already accept it while npm's `latest` tag remains older. Dep Beacon explains that state and does not offer a no-op edit or downgrade.

### After installing or updating

Zed normally starts Dep Beacon when a supported manifest opens. If the manifest was already open while installing, updating, or rebuilding the extension, focus that file and run `editor: restart language server` once. Closing and reopening the manifest also attaches the new server version.

### Optional inline status

The default experience does not need inline hints or CodeLens. Users who prefer a status beside every dependency can enable Zed's inlay hints:

```json
{
  "inlay_hints": {
    "enabled": true,
    "show_other_hints": true
  }
}
```

Hints use short signals such as `↑ 18.3.1 → 19.1.0`, `⚠ high risk`, and `✓ 19.1.0`.

## Zed Agent

This development build registers a local MCP server automatically for project folders,
excluding the home directory and the filesystem root. The server can start before
you trust a project. It reads saved manifests only when an agent requests a review.
Check **Settings → AI → MCP Servers** for Dep Beacon. To keep editor diagnostics
and turn off the agent integration, disable Dep Beacon there or merge this setting
into your Zed user settings.

```json
{
  "context_servers": {
    "dep-beacon": { "enabled": false }
  }
}
```

Type `/dep-beacon-review` in the Agent Panel to plan updates and tests for the
saved `package.json`. Pass a relative path for another manifest, for example
`/dep-beacon-review apps/web/package.json`. The built-in prompt uses the same
instructions as the [optional skill](../../packages/dep-beacon-lsp/skills/dep-beacon/SKILL.md).
To use `/dep-beacon`, choose **Open skill in Zed** in a dependency hover or
the [skill guide](https://beacon.santi020k.com/docs/zed-extension#zed-skill).
Save it in your project. Zed Agent can then discover it automatically.

The read-only `review_dependencies` tool returns a brief to the agent and potentially
its model provider. Check [MCP permissions and external agent access](https://zed.dev/docs/ai/mcp).
The managed server honors registry restrictions in `.npmrc` and pnpm workspace files
independently of language server settings. Public npm and OSV remain the defaults for
unmarked names. Use `plan_updates` before editing, then `verify_updates` with the same
arguments after updating the lockfile. Both operate on saved files in the same session.
For a different registry, to disable OSV, or if the installed extension lacks
MCP support, use the [standalone server](../../packages/dep-beacon-lsp/README.md#manual-mcp-setup).
Keep only one Dep Beacon server active.

For a terminal review without an agent, [install the CLI in your project](../../packages/dep-beacon-lsp/README.md#agent-briefs)
and run `pnpm exec dep-beacon-lsp --brief package.json`. Zed's managed server may be
outside your shell's PATH.

## Settings

Configure the server under Zed's `lsp.dep-beacon.settings` key:

```json
{
  "lsp": {
    "dep-beacon": {
      "settings": {
        "checkVulnerabilities": true,
        "includePrerelease": false,
        "privatePackages": ["@team", "internal-lib"],
        "registryUrl": "https://registry.npmjs.org",
        "showUpdateDiagnostics": true
      }
    }
  }
}
```

`checkVulnerabilities` defaults to `true`, `includePrerelease` defaults to `false`, `registryUrl` defaults to the public npm registry, and `showUpdateDiagnostics` defaults to `true`.

Set `showUpdateDiagnostics` to `false` if you do not want every available dependency update to appear as a Zed warning:

```json
{
  "lsp": {
    "dep-beacon": {
      "settings": {
        "showUpdateDiagnostics": false
      }
    }
  }
}
```

This hides only update warnings. Security findings, invalid ranges, and missing packages remain visible, while dependency hovers and all individual and bulk update actions continue to work.

## Publishing

The npm language server is published as `@santi020k/dep-beacon-lsp`. The Zed registry points its `dep-beacon-lsp` entry at `extensions/dep-beacon-lsp` in this repository.

Publish and verify the exact matching `@santi020k/dep-beacon-lsp` version on npm
before updating the Zed extension registry. Zed has
[paused new MCP extension submissions](https://zed.dev/docs/extensions/publishing/prerequisites#mcp-server-extensions).
Acceptance of the managed MCP integration for the existing extension is uncertain.

The same registry environment used by `santi020k-theme` can be reused:

- Secret `ZED_EXTENSIONS_TOKEN`
- Variable `ZED_EXTENSIONS_FORK`
- Optional variable `ZED_EXTENSIONS_HEAD`

## License

MIT

## Resources

[Project overview](../../README.md) · [License](../../LICENSE)
