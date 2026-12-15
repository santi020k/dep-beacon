<p align="center">
  <a href="https://beacon.santi020k.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Dep Beacon — Every dependency. A clearer signal." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Documentation</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/built_with-Astro-393cdf?style=flat-square" alt="Built With: Astro"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Purpose](#purpose) · [Source map](#source-map) · [Build verification](#build-verification) · [Workspace commands](#workspace-commands) · [Resources](#resources)

## Purpose

The Astro site shows how to review npm updates, inspect OSV advisories, and create agent briefs.
Keep the [VS Code guide](src/pages/docs/vscode-extension.astro) aligned with the
[extension](../../packages/vscode-dep-beacon/README.md) and the
[Zed guide](src/pages/docs/zed-extension.astro) aligned with the
[language server and CLI](../../packages/dep-beacon-lsp/README.md).

## Source map

| Area                                       | Responsibility                                   |
| ------------------------------------------ | ------------------------------------------------ |
| [src](src)                                 | Pages, shared layout, and documentation content. |
| [src/data/demo.ts](src/data/demo.ts)       | Sample manifests, registry data, and briefs.     |
| [public](public)                           | Static identity and generated social assets.     |
| [og.config.mjs](og.config.mjs)             | Social image source.                             |
| [og.audit.config.mjs](og.audit.config.mjs) | Built-site metadata checks.                      |

## Build verification

The build generates social images, compiles Astro, and audits the output. The homepage and
VS Code guide render sample agent briefs with the [core formatter](../../packages/dep-beacon-core).
They use fixed package and advisory data so builds never need live dependency lookups.
Keep the React entry in the sample manifest aligned with the guide’s follow-up prompt.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                                  |
| ------------------------------- | -------------------------------------------------------- |
| Start local development         | `pnpm --filter @santi020k/dep-beacon-docs run dev`       |
| Build or compile this workspace | `pnpm --filter @santi020k/dep-beacon-docs run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/dep-beacon-docs run lint`      |
| Check types                     | `pnpm --filter @santi020k/dep-beacon-docs run typecheck` |
| Run workspace diagnostics       | `pnpm --filter @santi020k/dep-beacon-docs run check`     |
| Check browser interactions      | `pnpm run test:docs`                                    |

## Resources

[Project overview](../../README.md) · [License](../../LICENSE)
