# Dep Beacon

## 2.0.0

### Major Changes

- Introduce Echo, the new Dep Beacon icon, and refresh the extension toolbar, documentation, and project previews.
- Review the active manifest in a filterable picker, jump to a package or choose an update, and copy a local agent brief for one dependency or the whole file.
- Use **Plan Updates with AI** to choose a VS Code model, preview a request, and review a read-only Markdown plan for a manifest or a single package.
- Enable the optional `#depBeacon` tool in User Settings to share the active manifest’s brief with VS Code Chat in trusted workspaces.
- Simplify inline version hints and hovers and highlight high-severity advisories.
- Add local **Plan Updates** and **Verify Updates** commands to group changes and compare the current manifest with its most recent review in memory.
- Show npm and pnpm locked versions when available and resolve catalog references within the owning workspace.
- Respect private registry mappings and `depBeacon.privatePackages` exclusions. Omit private entries from agent briefs and reports and skip public advisory requests for custom registries.

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@2.0.0

## 1.4.0

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.4.0

## 1.3.0

### Minor Changes

- Refresh the dependency toolchain and documentation for the 1.3 release. The documentation
  adopts Lumen 4, keeps Dep Beacon's blue and teal identity, and adds accessible navigation,
  code examples, and optional page motion. Remove unused build dependencies and generated
  preview assets while preserving the public dependency-analysis APIs.

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.3.0

## 1.2.1

### Patch Changes

- Updated dependencies [[`ab88a3b`](https://github.com/santi020k/dep-beacon/commit/ab88a3b9527602b40fcb456de18dd0e973ce1a4c)]:
  - @santi020k/dep-beacon-core@1.2.1

## 1.2.0

### Minor Changes

- [#9](https://github.com/santi020k/dep-beacon/pull/9) [`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3) Thanks [@santi020k](https://github.com/santi020k)! - Improve large-workspace dependency analysis by limiting concurrent npm registry requests, treating temporary registry failures as unavailable instead of invalid dependencies, and automatically retrying those failures in Zed. Also discover nested pnpm workspace manifests, correctly parse pnpm override selectors, and ensure Zed runs its managed server version instead of a stale global binary.

### Patch Changes

- Updated dependencies [[`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3)]:
  - @santi020k/dep-beacon-core@1.2.0

## 1.1.1

### Patch Changes

- [#9](https://github.com/santi020k/dep-beacon/pull/9) [`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3) Thanks [@santi020k](https://github.com/santi020k)! - Improve large-workspace dependency analysis by limiting concurrent npm registry requests, treating temporary registry failures as unavailable instead of invalid dependencies, and automatically retrying those failures in Zed. Also discover nested pnpm workspace manifests, correctly parse pnpm override selectors, and ensure Zed runs its managed server version instead of a stale global binary.

- Updated dependencies [[`9403961`](https://github.com/santi020k/dep-beacon/commit/9403961a34eaeafa1027b0251f9b1697616748c3)]:
  - @santi020k/dep-beacon-core@1.1.1

## 1.1.0

### Minor Changes

- [`8d80d3f`](https://github.com/santi020k/dep-beacon/commit/8d80d3f6a1563e3f5b532a2428fdd6c936dfecf2) Thanks [@santi020k](https://github.com/santi020k)! - Launch Dep Beacon for Zed 1.0.0 with dependency hover details and catalog-aware quick fixes for individual, compatible, and latest dependency updates. Preserve valid JSON when applying Zed updates, refresh catalog-backed analysis after workspace changes, scope catalog edits to the owning workspace, and allow Zed users to hide update warnings without disabling hover details or update actions.

### Patch Changes

- Updated dependencies []:
  - @santi020k/dep-beacon-core@1.1.0

## 1.0.1

### Patch Changes

- [`971471c`](https://github.com/santi020k/dep-beacon/commit/971471ccfea10d9ab17b5ad1bcc8ee440ab0dac3) Thanks [@santi020k](https://github.com/santi020k)! - Release the dist-tag version handling and catalog loading race fixes.

- Updated dependencies [[`971471c`](https://github.com/santi020k/dep-beacon/commit/971471ccfea10d9ab17b5ad1bcc8ee440ab0dac3)]:
  - @santi020k/dep-beacon-core@1.0.1

## 1.0.0

### Major Changes

- [`3de4494`](https://github.com/santi020k/dep-beacon/commit/3de4494e78654920f0dfe7d95b4f25c0eb53821b) Thanks [@santi020k](https://github.com/santi020k)! - Initial Dep Beacon release with npm manifest CodeLens, pnpm workspace catalog support, OSV security checks, docs, and VS Code packaging.

### Patch Changes

- Updated dependencies [[`3de4494`](https://github.com/santi020k/dep-beacon/commit/3de4494e78654920f0dfe7d95b4f25c0eb53821b)]:
  - @santi020k/dep-beacon-core@1.0.0
