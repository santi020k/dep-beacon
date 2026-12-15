<p align="center">
  <a href="https://beacon.santi020k.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/santi020k/dep-beacon/main/docs/assets/readme/workspace-dark.png">
      <img src="https://raw.githubusercontent.com/santi020k/dep-beacon/main/docs/assets/readme/workspace-light.png" alt="Dep Beacon — Every dependency. A clearer signal." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">VS Code extension</h1>

<p align="center">
  <a href="https://github.com/santi020k/dep-beacon/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="https://github.com/santi020k/dep-beacon/blob/main/packages/vscode-dep-beacon/package.json"><img src="https://img.shields.io/badge/editor-VS_Code-393cdf?style=flat-square" alt="Editor: VS Code"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="#resources">Resources</a>
</p>

<details>
<summary>On this page</summary>

- [What You Get](#what-you-get)
- [Supported Files](#supported-files)
- [Review Dependencies](#review-dependencies)
- [Plan and Verify Updates](#plan-and-verify-updates)
- [Plan Updates with AI](#plan-updates-with-ai)
- [VS Code Chat](#vs-code-chat)
- [Copy an Agent Brief](#copy-an-agent-brief)
- [Status Colors](#status-colors)
- [Update Actions](#update-actions)
- [Commands](#commands)
- [Settings](#settings)
- [Privacy](#privacy)
- [Resources](#resources)

</details>

Dep Beacon adds dependency version and security signals to npm manifests in VS Code.

Open `package.json`, `pnpm-workspace.yaml`, or `pnpm-workspace.yml` and the extension highlights dependency ranges with inline status, diagnostics, and CodeLens update actions.

![Plan Updates with AI and version choices for a dependency in a pnpm catalog](https://raw.githubusercontent.com/santi020k/dep-beacon/main/packages/vscode-dep-beacon/resources/usage-preview.png)

## What You Get

- A keyboard-accessible dependency review grouped by status, with security findings first.
- Local update plans and before-and-after comparisons of ranges and locked versions.
- Read-only update plans from a model available in VS Code and an optional `#depBeacon` Chat tool.
- Local clipboard briefs for a single dependency or the current manifest.
- CodeLens and quick-fix actions for next patch, next minor, next major, and latest dependency updates.
- Bulk quick fixes for compatible updates or the latest available versions.
- Dependency hovers with resolved versions, available targets, npm links, and vulnerability details.
- Colored inline status for up-to-date, outdated, vulnerable, invalid, and missing ranges.
- Diagnostics for unpublished versions, missing packages, outdated ranges, and OSV vulnerabilities.
- pnpm workspace catalog support for default and named catalogs.
- Support for npm overrides, Yarn resolutions, pnpm overrides, and pnpm package extensions.
- Commands for sorting manifests, clearing cache, toggling prerelease versions, opening package pages, and starting dependency installs.

## Supported Files

- `package.json`: dependency sections, overrides, resolutions, and pnpm override blocks.
- `pnpm-workspace.yaml` / `pnpm-workspace.yml`: catalogs, overrides, and package extensions.

## Review Dependencies

Select the Dep Beacon icon in the editor toolbar or run **Dep Beacon: Review Dependencies**.
Filter by package, section, status, or advisory ID. Select a dependency to jump to its
declaration, plan an update locally or with AI, copy its agent brief, or choose a version. Each update shows the target file
and the range that will replace the current one. For a pnpm catalog reference, the edit
goes to the shared catalog. Use Back to return to your filtered list or Escape to close it.

For a `package.json`, Dep Beacon looks for the nearest saved npm or pnpm lockfile inside
the workspace folder. It prefers `npm-shrinkwrap.json` over `package-lock.json` in the
same directory and supports `pnpm-lock.yaml`. **Locked** identifies a version recorded
for the current package. If the lockfile is missing, ambiguous, or incompatible,
check the installed version separately. Catalog references use the nearest pnpm workspace.

## Plan and Verify Updates

1. Open a manifest and run **Dep Beacon: Plan Updates**. The read-only plan groups
   security findings, unresolved packages, lockfile refreshes and proposed version
   changes. It uses the same analysis as the editor and needs no AI model.
2. Apply the changes you choose, then refresh your lockfile with your package manager.
3. Return to the same manifest and run **Dep Beacon: Verify Updates**. Review changes
   to declarations and locked versions, along with any remaining issues. Run your
   project tests and check advisory fixes separately.

You can also use the checklist and verification buttons in **Review Dependencies**.
Dep Beacon remembers the last explicit review, plan, or copied brief for each manifest
in memory. Verification compares the whole file and keeps the original review for
repeat checks. Background checks and Chat requests leave it unchanged. Changing
workspace folders or reloading VS Code starts a new session. Verification also applies
your current privacy settings to removed packages.

## Plan Updates with AI

1. Run **Dep Beacon: Plan Updates with AI** for the active manifest. To focus on one
   dependency, select it in **Dep Beacon: Review Dependencies** and choose **Plan Updates with AI**.
2. Choose an available VS Code model from a provider such as GitHub Copilot.
3. Select **Preview Request** to inspect the brief and instructions. Choose **Send Request**
   to share them with the selected model.

Dep Beacon opens the proposed plan in a read-only Markdown document and leaves your
project unchanged. Verify the installed versions, advisory fixes, and suggested tests.
If no model is available or access is denied, Dep Beacon offers **Copy Agent Brief**.

## VS Code Chat

The `#depBeacon` tool is off by default. Enable `depBeacon.enableChatTool` in **User Settings**.
Open a supported local manifest inside a trusted workspace. Keep it active and ask Chat a question.

```text
#depBeacon Which updates should I prioritize and what should I test?
```

Once enabled, Chat may call the tool automatically. The tool requests confirmation
under VS Code’s approval settings and returns the active manifest’s brief to Chat.
Your settings determine whether VS Code displays a prompt.

## Copy an Agent Brief

Run **Dep Beacon: Copy Agent Brief** for the active manifest, or use the copy icon at
the top of the dependency list. For a single package, choose **Copy Agent Brief**
after selecting that dependency in the list.

The brief uses the current analysis to highlight advisories, unresolved entries, and
available versions. It asks your coding agent for a small update plan and tests. Review
the text before sharing, especially if you use private packages. A registry match
shows what the range allows. The brief lists locked versions separately when available.

## Status Colors

- Green `✓` means the declared range accepts the latest version.
- Yellow `↑` shows a version update. Yellow `⚠` marks a registry lookup failure or unresolved catalog.
- Orange `⚠` marks an OSV advisory with lower severity.
- Red `✕` marks invalid or missing entries. Red `⚠` signals high or critical risk.
- Muted `◆` marks dependencies managed outside npm.

## Update Actions

- `patch`: move to the newest patch in the current minor.
- `minor`: move to the nearest newer minor in the current major.
- `major`: move to the nearest newer major.
- `latest`: move to npm's latest dist-tag or newest stable version.

Dep Beacon preserves common range prefixes like `^` and `~` when it applies an update.
Use VS Code's quick-fix menu to update one dependency or apply compatible/latest updates across the current manifest.
Catalog-backed updates edit the matching entry in `pnpm-workspace.yaml` or `pnpm-workspace.yml`.
Up-to-date ranges can still show a `latest` action when the written range can be synced to the latest version, such as `^19.0.0` to `^19.2.7`.

## Commands

- `Dep Beacon: Review Dependencies`
- `Dep Beacon: Plan Updates`
- `Dep Beacon: Verify Updates`
- `Dep Beacon: Plan Updates with AI`
- `Dep Beacon: Copy Agent Brief`
- `Dep Beacon: Refresh Dependency Signals`
- `Dep Beacon: Clear Registry Cache`
- `Dep Beacon: Toggle Prerelease Versions`
- `Dep Beacon: Sort Current Manifest`
- `Dep Beacon: Run Package Install`
- `Dep Beacon: Open Documentation`
- `Dep Beacon: Show Debug Output`

Manual refreshes also write activation, scheduling, cache, parse, analysis, and diagnostic details to the `Dep Beacon` output channel.

## Settings

- `depBeacon.enable`: enable or disable Dep Beacon.
- `depBeacon.enableChatTool` lets VS Code Chat request a brief for the active manifest. This user setting defaults to `false`.
- `depBeacon.includePrerelease`: include prerelease versions in update targets.
- `depBeacon.checkVulnerabilities`: query OSV.dev for vulnerability summaries.
- `depBeacon.registryUrl`: use a custom npm-compatible registry.
- `depBeacon.privatePackages` skips lookups for exact package names or entire scopes.
- `depBeacon.cacheTtlMinutes`: control registry cache duration.
- `depBeacon.showInlineStatus`: show or hide inline status labels.
- `depBeacon.runInstallOnSave`: start dependency installs after supported manifest saves.
- `depBeacon.packageManager`: choose `auto`, `npm`, `pnpm`, or `yarn`.
- `depBeacon.docsUrl`: choose the documentation URL opened by Dep Beacon commands.

## Privacy

To keep private packages out of registry requests, advisory lookups, agent briefs,
plans, and verification reports, list their names or scopes in User Settings.

```json
{
  "depBeacon.privatePackages": ["@company", "internal-library"]
}
```

User, workspace, and folder exclusions combine. The review picker still shows the
local declarations. Dep Beacon checks registry mappings in user and project
`.npmrc` files and pnpm workspace files, without forwarding credentials. It skips
packages routed to a different private registry. When that registry matches your
configured endpoint, Dep Beacon can look up metadata there and omits those packages
from shared summaries. An explicit custom user registry takes precedence over workspace
settings. A workspace-specified custom registry requires workspace trust.

Briefs can include other package and catalog names, locked versions, and advisory IDs.
**Plan Updates with AI** shares the brief with your selected model after you confirm.
The optional Chat tool can also share it with Chat’s model. Both use VS Code’s model
providers and require no separate API key in Dep Beacon. Provider usage limits apply.
**Copy Agent Brief** writes to the clipboard without contacting a model.

Registry lookups send package names to the configured npm registry. With the default
public registry and vulnerability checks enabled, Dep Beacon sends public names
and locked versions (or registry matches when unavailable) to OSV.dev.
Turn off `depBeacon.checkVulnerabilities` to skip OSV queries.

## Resources

[Project overview](../../README.md) · [License](../../LICENSE)
