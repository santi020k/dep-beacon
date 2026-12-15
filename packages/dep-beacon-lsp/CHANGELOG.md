# @santi020k/dep-beacon-lsp

## 2.0.0

### Major Changes

- Align the language server and Zed extension with Dep Beacon 2. The Zed extension
  installs the matching language server automatically. Existing CLI flags, MCP
  tools and settings from 1.1.4 continue to work without changes.

## 1.1.4

### Patch Changes

- Add grouped plans, session-based verification and configuration snippets for five MCP clients.
- Respect private registry settings and direct npm and pnpm lockfile versions in reviews.

- Show a single-package agent brief in Zed hovers and distinguish unresolved catalogs in inline hints.
- Run `dep-beacon-lsp --brief` to print a dependency review from the terminal. Use
  `--registry-url` to choose a registry or `--no-osv` to skip advisory checks.
- Add the read-only `review_dependencies` tool and `/dep-beacon-review` prompt for Zed Agent
  and compatible MCP clients. The development extension starts the server automatically.
  For a standalone server, use `--mcp --workspace /absolute/path/to/project`.
- Share the prompt’s instructions as an optional `/dep-beacon` skill users can review and save in Zed.

- Updated dependencies []:
  - @santi020k/dep-beacon-core@2.0.0

## 1.1.3

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.4.0

## 1.1.2

### Reliability fixes

- Preserve catalog npm aliases in dependency update actions.
- Honor explicit Zed binary paths, arguments, and environment settings for local
  development while retaining the managed npm server by default.

### Patch Changes

- Keep Zed responsive in dependency-heavy workspaces by debouncing manifest edits, sharing in-flight analyses, and caching registry and vulnerability lookups across requests.
- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.3.0

## 1.1.1

### Patch Changes

- Updated dependencies [[`ab88a3b`](https://github.com/santi020k/dep-beacon/commit/ab88a3b9527602b40fcb456de18dd0e973ce1a4c)]:
  - @santi020k/dep-beacon-core@1.2.1

## 1.1.0

### Minor Changes

- [#9](https://github.com/santi020k/dep-beacon/pull/9) [`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3) Thanks [@santi020k](https://github.com/santi020k)! - Improve large-workspace dependency analysis by limiting concurrent npm registry requests, treating temporary registry failures as unavailable instead of invalid dependencies, and automatically retrying those failures in Zed. Also discover nested pnpm workspace manifests, correctly parse pnpm override selectors, and ensure Zed runs its managed server version instead of a stale global binary.

### Patch Changes

- Updated dependencies [[`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3)]:
  - @santi020k/dep-beacon-core@1.2.0

## 1.0.1

### Patch Changes

- [#9](https://github.com/santi020k/dep-beacon/pull/9) [`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3) Thanks [@santi020k](https://github.com/santi020k)! - Improve large-workspace dependency analysis by limiting concurrent npm registry requests, treating temporary registry failures as unavailable instead of invalid dependencies, and automatically retrying those failures in Zed. Also discover nested pnpm workspace manifests, correctly parse pnpm override selectors, and ensure Zed runs its managed server version instead of a stale global binary.

- Updated dependencies [[`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3)]:
  - @santi020k/dep-beacon-core@1.1.1

## 1.0.0

### Major Changes

- [`8d80d3f`](https://github.com/santi020k/dep-beacon/commit/8d80d3f6a1563e3f5b532a2428fdd6c936dfecf2) Thanks [@santi020k](https://github.com/santi020k)! - Launch Dep Beacon for Zed 1.0.0 with dependency hover details and catalog-aware quick fixes for individual, compatible, and latest dependency updates. Preserve valid JSON when applying Zed updates, refresh catalog-backed analysis after workspace changes, scope catalog edits to the owning workspace, and allow Zed users to hide update warnings without disabling hover details or update actions.

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.1.0
