<p align="center">
  <a href="https://beacon.santi020k.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Dep Beacon — Every dependency. A clearer signal." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Language server</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@santi020k/dep-beacon-lsp"><img src="https://img.shields.io/npm/v/@santi020k/dep-beacon-lsp?style=flat-square&amp;color=393cdf" alt="Published npm version"></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://github.com/santi020k/dep-beacon/blob/main/README.md">Project overview</a> ·
  <a href="https://github.com/santi020k/dep-beacon/blob/main/packages/dep-beacon-lsp/package.json">Package manifest</a> ·
  <a href="https://github.com/santi020k/dep-beacon/blob/main/packages/dep-beacon-lsp/CHANGELOG.md">Changelog</a> ·
  <a href="#resources">Resources</a>
</p>

<details>
<summary>On this page</summary>

- [Features](#features)
- [Usage](#usage)
- [Zed Agent and MCP](#zed-agent-and-mcp)
- [Agent briefs](#agent-briefs)
- [Settings](#settings)
- [Development](#development)
- [Related extension](#related-extension)
- [License](#license)
- [Resources](#resources)

</details>

`@santi020k/dep-beacon-lsp` provides dependency intelligence over the Language Server Protocol. It powers the Dep Beacon extension for Zed and reuses `@santi020k/dep-beacon-core` for manifest analysis, npm metadata, pnpm workspace catalogs, and OSV vulnerability checks.

The Zed adapter installs the language server automatically unless you configure an explicit `lsp.dep-beacon.binary` command.

## Features

- `package.json`, `pnpm-workspace.yaml`, and `pnpm-workspace.yml` support.
- Compact dependency status inlay hints and CodeLens.
- Actionable project diagnostics for updates and security issues.
- Quick fixes for patch, minor, major, and latest updates.
- Bulk actions for compatible updates and latest versions.
- npm document links.
- Default and named pnpm catalog resolution.
- Optional OSV.dev vulnerability checks.
- Terminal reviews and plans, read-only MCP tools, and a built-in review prompt.

## Usage

The package exposes the `dep-beacon-lsp` executable. LSP clients should launch it over standard input and output:

```sh
dep-beacon-lsp --stdio
```

The Zed adapter pins its managed npm package to the adapter version. To test local changes,
run `pnpm run build:zed:dev` and follow the
[adapter installation guide](../../extensions/dep-beacon-lsp/README.md#install-as-a-development-extension).
The development build includes this server for editor features and Zed Agent.

In Zed, the server publishes default-visible diagnostics for dependency updates, invalid ranges, missing packages, and OSV findings. It also provides:

- hover details for range resolution, npm tags, targets, and security findings;
- per-dependency patch, minor, major, and latest edits;
- manifest-wide compatible and latest edits;
- catalog-aware workspace edits that update `pnpm-workspace.yaml`;
- optional compact inlay hints.

No action is returned when the selected dependency already has the correct manifest range. This includes packages whose range accepts a version published under `next` while npm's `latest` tag is older.

## Zed Agent and MCP

The development extension starts a local MCP server automatically for project
folders. It rejects the home directory and filesystem root. Check **Settings → AI → MCP Servers**
and your [agent profile and tool permissions](https://zed.dev/docs/ai/mcp).
Zed can forward the server to compatible external agents over ACP.

In Zed’s Agent Panel, use `/dep-beacon-review` for the root manifest or
`/dep-beacon-review apps/web/package.json` for a workspace package.
The built-in MCP prompt asks the agent to prioritize updates and suggest tests before
editing. You can also ask the agent to call `review_dependencies` directly.
The tool accepts two optional arguments.

- `manifest` defaults to `package.json`. Pass a workspace-relative path to a saved
  `package.json`, `pnpm-workspace.yaml`, or `pnpm-workspace.yml`.
- `packageName` limits the brief to one exact dependency name, including its scope.

The MCP server reads saved files and returns the brief to the agent. The agent can send
private names, versions, and advisory IDs to its model provider. Dep Beacon makes no
direct model calls in this mode. The managed server uses the public npm and OSV
defaults described below. Both MCP modes use their own settings and honor registry restrictions.

Use `plan_updates` for a grouped upgrade plan. After changes, save the manifest and refresh its
lockfile, then call `verify_updates` with the same arguments. Each review or plan replaces the
baseline for that manifest and filter. The server retains up to 24 baselines in memory until
it restarts. Verification compares saved files without running installs or tests.

The built-in prompt works without a skill. To reuse its instructions as a named
skill, select **Open skill in Zed** in a dependency hover or
the [skill guide](https://beacon.santi020k.com/docs/zed-extension#zed-skill).
Review it and save it in your project. Alternatively, copy the packaged
[`skills/dep-beacon/SKILL.md`](skills/dep-beacon/SKILL.md) to
`.agents/skills/dep-beacon/SKILL.md` in a trusted project. Zed Agent can then
[load the skill automatically](https://zed.dev/docs/ai/skills) or via `/dep-beacon`.

### Connect other agents

From the root of the project to review, generate a local configuration for one client.
Use an installed CLI with `--mcp-config` in its help or substitute
`node /path/to/dep-beacon/packages/dep-beacon-lsp/dist/server.cjs` for `dep-beacon-lsp`
after building locally. Use a stable installation because the output includes absolute
paths to Node, the server and the current project.

| Client | Command | Project file |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | `dep-beacon-lsp --mcp-config codex` | `.codex/config.toml` |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `dep-beacon-lsp --mcp-config claude` | `.mcp.json` |
| [Cursor](https://cursor.com/docs/context/mcp) | `dep-beacon-lsp --mcp-config cursor` | `.cursor/mcp.json` |
| [VS Code](https://code.visualstudio.com/docs/copilot/customization/mcp-servers) | `dep-beacon-lsp --mcp-config vscode` | `.vscode/mcp.json` |
| [Zed](https://zed.dev/docs/ai/mcp) | `dep-beacon-lsp --mcp-config zed` | `.zed/settings.json` |

Merge the printed snippet into local settings and approve the server in your client.
The command writes no files. Add `--exclude @team`, `--no-osv` or `--registry-url URL`
to include those options in the setting. Do not commit machine-specific paths.

### Manual MCP setup

Zed has [paused new MCP extension submissions](https://zed.dev/docs/extensions/publishing/prerequisites#mcp-server-extensions).
Use a standalone server if your registry version lacks MCP, if you need custom lookup
settings, or for another MCP client. Keep only one Dep Beacon server active per project.

Use a version of `@santi020k/dep-beacon-lsp` that lists `--mcp` in `dep-beacon-lsp --help`.
For a published version, install it with `npm install -g @santi020k/dep-beacon-lsp`.
Merge this entry into a trusted project’s `.zed/settings.json`. Replace the workspace
path with the project’s absolute path. Use the full executable path if Zed cannot
find `dep-beacon-lsp` on its `PATH`.

```json
{
  "context_servers": {
    "dep-beacon": {
      "command": "dep-beacon-lsp",
      "args": ["--mcp", "--workspace", "/absolute/path/to/project"]
    }
  }
}
```

For an unpublished build, set `command` to the Node executable and prepend the absolute
path to `packages/dep-beacon-lsp/dist/server.cjs` to `args`.
Append `--registry-url` and a URL as separate arguments to select another registry.
Use `--no-osv` to skip advisory queries. The stdio server uses a fixed workspace.
Avoid global settings for private projects because agents in other windows could access them.

## Agent briefs

Hover a dependency in Zed to read its **Agent brief**. For a whole manifest, run the
language server's terminal command from your workspace root. The Zed-managed binary may
be outside your shell's PATH. If the CLI is missing, install it in your project with
`pnpm add -D @santi020k/dep-beacon-lsp`. Then run any of these commands.

```sh
pnpm exec dep-beacon-lsp --brief
pnpm exec dep-beacon-lsp --brief packages/web/package.json
pnpm exec dep-beacon-lsp --brief pnpm-workspace.yaml --registry-url https://registry.example.org --no-osv
```

The command reads the saved manifest and resolves pnpm catalog references up to the
working directory. It prints a review request with package names, declared ranges, resolved
versions, candidate releases and available advisories. It leaves files untouched and
does not send the brief to a model. Review names before sharing any private dependencies.

Use `--plan` for a grouped update plan without a model. The CLI and MCP server check
direct dependencies against npm lockfile versions 1–3 (root only for v1) and pnpm v9
importers. OSV receives names and matching locked versions, falling back to registry
matches. Neither mode reads editor settings.

User and project `.npmrc` rules and pnpm workspace settings can restrict lookups.
Private scopes stay off public npm and OSV. Dep Beacon contacts a matching custom
registry only if you explicitly configure it and never forwards authentication
tokens. A custom registry disables OSV. Use `--no-osv` for public npm without OSV.
To exclude other names from lookups and briefs, repeat `--exclude @team` or
`--exclude internal-lib`, or set `DEP_BEACON_PRIVATE_PACKAGES` to a comma-separated list.
Unmarked dependencies can still be shared. Verify installed versions and advisory fixes separately.

## Settings

LSP clients can send these values under `depBeacon`:

- `privatePackages` excludes exact names and scopes from requests and briefs.
- `checkVulnerabilities` enables OSV.dev checks and defaults to `true`.
- `includePrerelease` includes prerelease versions and defaults to `false`.
- `registryUrl` selects the npm-compatible registry and defaults to `https://registry.npmjs.org`.
- `showUpdateDiagnostics` publishes available updates as warnings and defaults to `true`.

Set `showUpdateDiagnostics` to `false` to keep update details and code actions available without adding a warning for every outdated dependency. Security findings, invalid ranges, and missing packages continue to publish diagnostics.

## Development

From the repository root:

```sh
pnpm --filter @santi020k/dep-beacon-core build
pnpm --filter @santi020k/dep-beacon-lsp build
pnpm --filter @santi020k/dep-beacon-lsp typecheck
pnpm --filter @santi020k/dep-beacon-lsp test
pnpm --filter @santi020k/dep-beacon-lsp validate:extension
```

The TypeScript server is implemented in `src/server.ts` and bundled to `dist/server.cjs` for publication.

## Related extension

The Rust/WASM Zed adapter is maintained separately in [`extensions/dep-beacon-lsp`](../../extensions/dep-beacon-lsp).

## License

MIT

## Resources

[Project overview](https://github.com/santi020k/dep-beacon/blob/main/README.md) · [License](https://github.com/santi020k/dep-beacon/blob/main/LICENSE)
