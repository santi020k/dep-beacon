<p align="center">
  <a href="https://beacon.santi020k.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-dark.svg">
      <img src="docs/assets/readme/hero-light.svg" alt="Dep Beacon — Every dependency. A clearer signal." width="1200" height="360">
    </picture>
  </a>
</p>

<h1 align="center">Dep Beacon</h1>

<p align="center">Dependency intelligence where you edit your manifests.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@santi020k/dep-beacon-core"><img src="https://img.shields.io/npm/v/@santi020k/dep-beacon-core.svg?label=core&amp;style=flat-square&amp;color=393cdf" alt="npm core"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license"></a>
  <a href="https://github.com/santi020k/dep-beacon/actions/workflows/ci.yml"><img src="https://github.com/santi020k/dep-beacon/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/santi020k/dep-beacon/actions/workflows/codeql.yml"><img src="https://github.com/santi020k/dep-beacon/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=santi020k.vscode-dep-beacon"><img src="https://badgen.net/vs-marketplace/v/santi020k.vscode-dep-beacon?label=VS%20Marketplace" alt="VS Marketplace"></a>
  <a href="https://open-vsx.org/extension/santi020k/vscode-dep-beacon"><img src="https://img.shields.io/open-vsx/v/santi020k/vscode-dep-beacon" alt="Open VSX"></a>
</p>

Dep Beacon checks npm versions, pnpm catalogs, and OSV advisories in VS Code and Zed.
Review dependencies in your manifest, plan updates with AI in VS Code or Zed, or share a brief with a coding agent.

[Documentation](https://beacon.santi020k.com) ·
[VS Code](https://marketplace.visualstudio.com/items?itemName=santi020k.vscode-dep-beacon) ·
[Open VSX](https://open-vsx.org/extension/santi020k/vscode-dep-beacon) ·
[npm packages](#packages) ·
[Releases](https://github.com/santi020k/dep-beacon/releases) ·
[Issues](https://github.com/santi020k/dep-beacon/issues)

**Explore:** [Packages](#packages) · [Quick Start](#quick-start) · [AI in VS Code](#ai-in-vs-code) · [Zed Agent](#zed-agent) · [Agent briefs](#agent-briefs) · [Use in Zed](#use-in-zed) · [Commits](#commits) · [Local Extension Debugging](#local-extension-debugging) · [Status Colors](#status-colors)

## In your editor

Select either preview for a full-size capture of the [sample workspace](examples/sample-workspace).
The versions and warnings reflect the project at capture time.

| VS Code                                                                                            | Zed                                                                                        |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [![Dep Beacon in VS Code](apps/docs/public/usage-preview.png)](apps/docs/public/usage-preview.png) | [![Dep Beacon in Zed](apps/docs/public/zed-preview.jpg)](apps/docs/public/zed-preview.jpg) |

## Packages

| Package or surface                                       | Purpose                                                                                                     | Distribution                                                                                                                                                               |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@santi020k/dep-beacon-core`](packages/dep-beacon-core) | Manifest analysis, npm metadata, semver ranges, and OSV advisories                                          | [npm](https://www.npmjs.com/package/@santi020k/dep-beacon-core)                                                                                                            |
| [`vscode-dep-beacon`](packages/vscode-dep-beacon)        | Dependency review, agent briefs, CodeLens, diagnostics, updates, sorting, caching, and install on save       | [VS Marketplace](https://marketplace.visualstudio.com/items?itemName=santi020k.vscode-dep-beacon) · [Open VSX](https://open-vsx.org/extension/santi020k/vscode-dep-beacon) |
| [`@santi020k/dep-beacon-lsp`](packages/dep-beacon-lsp)   | Language server for diagnostics, hovers, and update actions, plus a CLI and MCP server for agent briefs     | [npm](https://www.npmjs.com/package/@santi020k/dep-beacon-lsp)                                                                                                             |
| [`extensions/dep-beacon-lsp`](extensions/dep-beacon-lsp) | Thin Rust/WASM adapter for Zed                                                                              | Zed registry source                                                                                                                                                        |
| [`apps/docs`](apps/docs)                                 | Guides, configuration, and product documentation                                                            | [Documentation](https://beacon.santi020k.com)                                                                                                                              |

## Quick Start

For VS Code, install **Dep Beacon** from the linked Marketplace or Open VSX listing,
then open a project’s `package.json`. Run **Dep Beacon: Review Dependencies** or select
the Dep Beacon icon in the editor toolbar. Filter by package, status, or section,
then select an entry to jump to its declaration, copy a brief, or apply an update.
See [Use in Zed](#use-in-zed) for the language server workflow.

Local development requires Node.js 22.23.4 or newer and the pnpm version declared in `package.json`.

To develop this repository locally:

```sh
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run lint
```

## AI in VS Code

Run **Dep Beacon: Plan Updates with AI** for the active manifest, or choose a package
in **Review Dependencies** and select **Plan Updates with AI**. Choose a VS Code model,
preview the instructions and brief, then confirm to send. The plan opens as read-only
Markdown without changing your files. If no model is available or access is denied,
you can copy the brief instead.

For [VS Code Chat](https://beacon.santi020k.com/docs/vscode-extension#chat-tool),
enable `depBeacon.enableChatTool` in User Settings (off by default). Open a supported
local manifest in a trusted workspace and ask
`#depBeacon Which updates should I prioritize and what should I test?`
Chat can also call the tool automatically. VS Code’s approval settings govern confirmation.

Both workflows can share private package names, versions, and advisory IDs with a model.
Your provider’s usage limits apply. Dep Beacon needs no separate API key.

## Zed Agent

The [development build](extensions/dep-beacon-lsp/README.md#install-as-a-development-extension)
starts Dep Beacon’s MCP server automatically for local projects. In Zed’s Agent Panel,
type `/dep-beacon-review` for the saved root manifest or
`/dep-beacon-review apps/web/package.json` for a workspace package. The prompt asks
for an update plan and tests. No skill installation is required.

The read-only `review_dependencies` tool queries public npm and OSV. It returns a
brief to the agent, which may share private package names, versions, and advisory IDs
with its model provider. Check [Zed’s tool permissions](https://zed.dev/docs/ai/mcp#tool-permissions).

Zed has [paused new MCP extension submissions](https://zed.dev/docs/extensions/publishing/prerequisites#mcp-server-extensions).
If your registry version lacks MCP support or you need custom lookup settings, use the
[manual setup](https://beacon.santi020k.com/docs/zed-extension#manual-mcp).
Keep a single server active. To use the same workflow as a named skill, open the
[optional skill in Zed](https://beacon.santi020k.com/docs/zed-extension#zed-skill)
and save it in a trusted project. Zed Agent can then discover it or load it via `/dep-beacon`.

## Plan and verify changes

- **VS Code** — Run **Dep Beacon: Plan Updates** to group changes without a model.
  After editing and refreshing the lockfile, run **Dep Beacon: Verify Updates** on the same manifest.
- **Zed and MCP clients** — Start with `plan_updates` or `review_dependencies`.
  After saving your changes, call `verify_updates` with the same arguments in the same session.
  [Generate a project configuration](packages/dep-beacon-lsp/README.md#connect-other-agents)
  for Codex, Claude Code, Cursor, VS Code or Zed.
- **Browser** — Choose **Try your manifest** in the [website demo](https://beacon.santi020k.com/).
  The playground checks declarations locally. It omits names by default and makes no registry queries.

Dep Beacon checks direct dependencies against matching npm and pnpm lockfile entries.
OSV uses the locked version when available and the registry match otherwise. A matching lockfile
cannot confirm what is installed on disk. Run project tests and verify advisory fixes separately.

## Agent briefs

A brief gives a coding agent the declared ranges, resolved versions, update targets,
and reported OSV advisories it needs to propose a change and tests. Check the lockfile
against the proposed versions before approving edits.

- **VS Code** — Run **Dep Beacon: Copy Agent Brief** for the active manifest. For one package,
  choose it in **Review Dependencies** and select **Copy Agent Brief**.
- **Zed** — Hover over a dependency for a short brief.
- **Terminal** — Run the following command from the workspace root to print a brief
  for the saved manifest. Use `--plan` for a grouped plan instead.
  The CLI respects registry restrictions in `.npmrc` and pnpm workspace files.
  To omit unmarked private names, use `--exclude @team` or `--exclude internal-lib`.
  A custom `--registry-url` disables public OSV queries.

```sh
npx --package @santi020k/dep-beacon-lsp dep-beacon-lsp --brief package.json
```

Copy Agent Brief, the website demo, and the `--brief` command work without contacting a model.
Inspect package and catalog names before sharing the text. See the
[sample brief](https://beacon.santi020k.com/docs/vscode-extension#agent-briefs)
and [CLI examples](https://beacon.santi020k.com/docs/zed-extension#agent-briefs).

## Use in Zed

Zed diagnostics and bulk updates require Dep Beacon `0.0.3` or newer. Install the extension, then open `package.json`, `pnpm-workspace.yaml`, or `pnpm-workspace.yml`.

- Outdated dependencies appear as warnings.
- Security findings appear as warnings or errors based on severity.
- Click Zed's error and warning indicator or run `diagnostics: deploy` to review actionable dependencies from open manifests.
- Place the cursor on an actionable dependency and use `cmd-.` on macOS or `ctrl-.` on Linux and Windows for patch, minor, major, latest, or bulk updates.
- Hover a dependency for its resolved range, npm `latest` tag, available targets, and vulnerability details.

These editor features need no Zed settings. Optional inlay hints can add compact status beside every dependency. See the [Zed extension guide](https://beacon.santi020k.com/docs/zed-extension) for the complete workflow and pnpm catalog behavior.

To try the development build with [Zed Agent](#zed-agent), run `pnpm run build:zed:dev`
from the repository root. Run `zed: install dev extension` in Zed and select `dist/zed-extension`.
This replaces the installed registry version.

To package the VS Code extension locally:

```sh
pnpm run package:extension
```

To run the same local gate used before publishing:

```sh
pnpm run validate
```

## Commits

Install [Quality v1.3.0](https://github.com/santi020k/quality/releases/tag/v1.3.0)
before configuring Git hooks. On macOS and Linux, its installer verifies the native binary checksum:

```sh
curl --proto '=https' --tlsv1.2 -fsSL \
  https://raw.githubusercontent.com/santi020k/quality/main/install.sh \
  | sh -s -- santi020k/quality v1.3.0
pnpm run hooks:install
quality hooks status
```

On Windows, install the native executable from the linked release, add it to `PATH`,
then run the same hook commands. Repeat hook installation for each clone or worktree.
`pnpm install` installs the JavaScript dependencies; it does not install Quality or Git hooks.

Run `pnpm commit` after staging the intended changes. Commitprompt applies its
included Conventional Commit rules, collects the message interactively,
validates it, previews it, and asks before creating the commit.

Automation can discover the same rules with
`pnpm exec commitprompt types --json`,
`pnpm exec commitprompt scopes --json`, and
`pnpm exec commitprompt instructions --json`. It can then format structured
fields or validate an exact message without opening the questionnaire. The
`commit-msg` hook validates every Git commit through Commitprompt, including
messages generated by the included VS Code and Zed workspace instructions.

## Local Extension Debugging

Open the repo in VS Code and use Run and Debug:

- `Dep Beacon: Extension (Build Once)` builds the core and extension, then opens `examples/sample-workspace`.
- `Dep Beacon: Extension (Watch)` is for active development after starting the `vscode-dep-beacon: dev` task.
- `Dep Beacon: Extension (Current Workspace)` opens the repo itself in the Extension Host.

Local launch configurations mirror Dep Beacon output to `.vscode/dep-beacon-extension-host.log`.
If the Extension Development Host reports `The window terminated unexpectedly (reason: 'killed', code: '15')`, that means it received `SIGTERM`; check this log file first, then VS Code's `Developer: Open Logs Folder` command for the Extension Host logs.

The sample workspace includes `package.json` and `pnpm-workspace.yaml` entries for regular dependencies, catalogs, overrides, and package extensions.

## Documentation validation

Run `pnpm exec playwright install chromium webkit` once, then `pnpm run test:docs`
to build and check every route at 320, 375, 768, and 1440 pixels in both themes.
The suite also checks mobile focus restoration, route changes, theme persistence,
and keyboard-operated editor examples. `pnpm run validate` remains the full package gate.

See [the 1.3 release notes](docs/release-v1.3.0.md) for design decisions, migration,
validation, and the automated publication boundary.

See [affected CI validation](docs/affected-ci.md) for the v1.4 rollout, benchmark,
full-validation fallback, and recovery procedure, and the
[MSAL regression tests](docs/security-msal-backport.md) for the publishing toolchain.

## Versioning

All workspaces in `packages/` and `apps/` share one major version. Minor and patch
releases are independent. For example, core 2.3.1, VS Code 2.2.0, the language server
2.1.4 and the docs app 2.0.0 can ship together. The Zed adapter installs the exact
language server version, so `pnpm run version-packages` keeps those two in sync.

For a major release, include every product workspace in the major changesets,
including the private VS Code extension and docs app. CI checks the resulting
release plan. For smaller releases, add changesets for the affected workspaces.
Run `pnpm run check:versions` to verify the manifests locally. The private tooling
root and example fixtures are outside this policy.

## Environment

Infisical's configured development environment is the source of truth for local secrets.
Use `infisical run --env dev -- <command>` for commands that require credentials.
`.env.example` documents supported names; keep actual values out of committed files:

- `GH_TOKEN` locally for GitHub API access. Do not create a custom `GITHUB_TOKEN` secret; GitHub Actions provides its runtime token automatically.
- `NPM_TOKEN`
- `OVSX_PAT`
- `ZED_EXTENSIONS_TOKEN` for pushing a Zed registry update branch
- `ZED_EXTENSIONS_FORK`, for example `santi020k/extensions`
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- optional `CLOUDFLARE_PAGES_PROJECT_NAME`
- optional `TURBO_TOKEN` and `TURBO_TEAM`

Current publishing and deployment workflows consume GitHub Actions secrets and variables.
The manual Infisical workflow checks OIDC connectivity; it does not migrate those workflows
or synchronize credentials. Never commit credentials or local `.env` files.

The VS Code Marketplace uses [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace).
Under publisher `santi020k`, create a policy for owner `santi020k`, repository
`dep-beacon`, workflow `release.yml` and environment `release`. GitHub supplies a
fresh OIDC identity for each exchange. The workflow needs no Marketplace secret.

To check access without deploying or publishing, run both workflows on `main`
with the verification flags shown below.

```sh
gh workflow run ci.yml --ref main -f verify_credentials=true
gh workflow run release.yml --ref main -f verify_only=true
```

CI checks npm identity, Open VSX access, Cloudflare project access and Zed fork
permissions. Release pushes to `main` repeat those checks and wait for a
verification-only Release run on the same commit before deploying the site.
The Release workflow checks its Marketplace identity again before publishing.
Keep npm, Open VSX, Zed and Cloudflare credentials in repository secrets and
`ZED_EXTENSIONS_FORK` in repository variables. Environment overrides can change
which credentials a delivery job uses. Verify npm publishing rights and
Cloudflare Pages write access separately.

See [Zed registry publishing](docs/zed-registry-publishing.md) for the least-privilege
branch preparation and required human-authored upstream submission.

## What It Tracks

- `package.json` dependency sections, peer dependencies, optional dependencies, npm `overrides`, Yarn `resolutions`, and pnpm `pnpm.overrides`.
- `pnpm-workspace.yaml` `catalog`, named `catalogs`, `overrides`, and `packageExtensions`.
- npm registry latest, next minor, next major, and prerelease-aware updates.
- OSV.dev vulnerability results for npm packages.

## Status Colors

- **Green** means the declared range accepts the latest stable version.
- **Yellow** marks an available update, unresolved catalog, or unavailable registry.
- **Orange** marks a low- or medium-severity advisory.
- **Red** marks an invalid range, missing package or version, or a high- or critical-severity advisory.

## Find your next step

| Resource                                                           | Use it for                                |
| ------------------------------------------------------------------ | ----------------------------------------- |
| [`@santi020k/dep-beacon-core`](packages/dep-beacon-core/README.md) | Focused installation and usage reference. |
| [`@santi020k/dep-beacon-lsp`](packages/dep-beacon-lsp/README.md)   | Focused installation and usage reference. |

## License

MIT. See [LICENSE](LICENSE).
