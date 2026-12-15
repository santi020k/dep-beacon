// Keep browser entry points independent of the filesystem and network clients.
export { parsePackageJsonManifest } from './package-json.js'
export { isNpmPackageName } from './package-name.js'
export { parsePnpmWorkspaceManifest } from './pnpm-workspace.js'
export type { DependencyEntry, ManifestParseResult } from './types.js'
export { normalizeDependencySpec } from './versions.js'
export { valid, validRange } from 'semver'
