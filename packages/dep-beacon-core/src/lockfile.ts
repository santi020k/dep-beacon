import { createHash } from 'node:crypto'

import { satisfies, valid, validRange } from 'semver'
import { parse } from 'yaml'

import { isNpmPackageName, stripNpmAlias } from './package-name.js'
import type { DependencyEntry, ProjectLockfile } from './types.js'
import type { NormalizedDependencySpec } from './versions.js'

export type LockfileLookup = (dependency: DependencyEntry, normalized: NormalizedDependencySpec) => string | undefined

const DIRECT = new Set(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])

const matchingVersion = (
  candidate: string | undefined,
  spec: string,
  declarationMatches: boolean
): string | undefined => {
  const version = valid(candidate)

  if (!version || !spec) return undefined

  if (validRange(spec)) return satisfies(version, spec) ? version : undefined

  // A tag can move after installation. Only trust a pin tied to that exact declaration.
  return declarationMatches && /^[a-z][a-z0-9._-]*$/iu.test(spec) ? version : undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
)

const field = (value: unknown, key: string): unknown => (
  isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined
)

const digest = (text: string): string => createHash('sha256').update(text).digest('base64')

const pnpmKey = (section: string, name: string, target: string, specifier: string): string => (
  digest(JSON.stringify([section, name, target, specifier]))
)

const pnpmVersion = (name: string, version: string): { target: string, version: string } | undefined => {
  // A pnpm peer context may itself contain several nested peer contexts.
  const peers = version.indexOf('(')

  if (peers >= 0 && !version.endsWith(')')) return undefined

  const base = peers < 0 ? version : version.slice(0, peers)
  const separator = base.lastIndexOf('@')
  const target = separator > 0 ? base.slice(0, separator) : name
  const value = valid(separator > 0 ? base.slice(separator + 1) : base)

  return value && isNpmPackageName(target) ? { target, version: value } : undefined
}

const lockedDeclaration = (
  catalogs: unknown,
  name: string,
  specifier: string,
  version: string
): string | undefined => {
  if (catalogs === undefined || !specifier.startsWith('catalog:')) return specifier

  // The importer can still say "catalog:" after its source range changes.
  const catalog = field(catalogs, specifier.slice('catalog:'.length) || 'default')
  const record = field(catalog, name)
  const range = field(record, 'specifier')
  const pinned = field(record, 'version')

  if (typeof range !== 'string' || typeof pinned !== 'string' || valid(pinned) !== version) return undefined

  return `${specifier} (${range})`
}

const pnpmVersions = (project: unknown, catalogs: unknown): LockfileLookup => {
  const versions = new Map<string, string>()
  const checkCatalogs = catalogs !== undefined

  for (const section of DIRECT) {
    const entries = field(project, section)

    if (!isRecord(entries)) continue

    for (const [name, entry] of Object.entries(entries)) {
      const version = field(entry, 'version')
      const specifier = field(entry, 'specifier')

      if (typeof version !== 'string' || typeof specifier !== 'string') continue

      const pinned = pnpmVersion(name, version)

      if (!pinned) continue

      const declaration = lockedDeclaration(catalogs, name, specifier, pinned.version)

      if (declaration) versions.set(pnpmKey(section, name, pinned.target, declaration), pinned.version)
    }
  }

  return (entry, normalized) => {
    const declaration = checkCatalogs ? normalized.displaySpec : entry.spec
    const version = versions.get(pnpmKey(entry.section, entry.packageName, normalized.packageName, declaration))

    return matchingVersion(version, normalized.spec, declaration === normalized.displaySpec)
  }
}

// YAML parsing dominates repeated editor refreshes. Cache one importer, retaining
// only digests and semver values instead of the lockfile, URLs or raw declarations.
let lastImporter: { key: string, lookup: LockfileLookup } | undefined

const parsePnpm = (text: string, importer: string): LockfileLookup | undefined => {
  const key = digest(text) + digest(importer)

  if (lastImporter?.key === key) return lastImporter.lookup

  const root: unknown = parse(text, { logLevel: 'error', maxAliasCount: 0 })
  const format = field(root, 'lockfileVersion')

  if (format !== '9.0' && format !== 9) return undefined

  const lookup = pnpmVersions(field(field(root, 'importers'), importer), field(root, 'catalogs'))

  lastImporter = { key, lookup }

  return lookup
}

const installedVersion = (entry: unknown, name: string, target: string): string | undefined => {
  const version = field(entry, 'version')

  if (field(entry, 'link') || (field(entry, 'name') ?? name) !== target) return undefined

  return typeof version === 'string' ? version : undefined
}

const npmVersion = (
  packages: unknown,
  importer: string,
  dependency: DependencyEntry,
  normalized: NormalizedDependencySpec
): string | undefined => {
  const project = field(packages, importer)
  const declared = field(field(project, dependency.section), dependency.packageName)

  if ((importer || project !== undefined) && declared !== dependency.spec) return undefined

  // A local install shadows a hoisted install, even if the local copy is stale.
  const folders = importer ? importer.split('/') : []

  for (let depth = folders.length; depth >= 0; depth -= 1) {
    const key = [...folders.slice(0, depth), 'node_modules', dependency.packageName].join('/')
    const entry = field(packages, key)

    if (entry !== undefined) {
      const version = installedVersion(entry, dependency.packageName, normalized.packageName)

      return matchingVersion(version, normalized.spec, declared === normalized.displaySpec)
    }
  }

  return undefined
}

const legacyVersion = (
  root: unknown,
  dependency: DependencyEntry,
  normalized: NormalizedDependencySpec
): string | undefined => {
  const entry = field(field(root, 'dependencies'), dependency.packageName)
  const version = field(entry, 'version')

  if (typeof version !== 'string') return undefined

  const alias = stripNpmAlias(dependency.packageName, version)

  // npm v1 records the installed version but has no manifest declaration to match.
  return alias.packageName === normalized.packageName ? matchingVersion(alias.spec, normalized.spec, false) : undefined
}

const parseLockfile = (lockfile: ProjectLockfile): LockfileLookup | undefined => {
  const { importer, name, text } = lockfile

  if (name === 'pnpm-lock.yaml') return parsePnpm(text, importer)

  const root: unknown = JSON.parse(text)
  const format = field(root, 'lockfileVersion')

  if (format === 1 && importer === '.') return (entry, spec) => legacyVersion(root, entry, spec)

  if (format !== 2 && format !== 3) return undefined

  const packages = field(root, 'packages')

  return (entry, spec) => npmVersion(packages, importer === '.' ? '' : importer, entry, spec)
}

export const createLockfileLookup = (lockfile?: ProjectLockfile): LockfileLookup | undefined => {
  if (!lockfile) return undefined

  try {
    const lookup = parseLockfile(lockfile)

    if (!lookup) return undefined

    return (entry, normalized) => {
      if (entry.source !== 'package-json' || !DIRECT.has(entry.section) || !isNpmPackageName(entry.packageName)) {
        return undefined
      }

      if (!isNpmPackageName(normalized.packageName)) return undefined

      return lookup(entry, normalized)
    }
  } catch {
    // A malformed or partially written lockfile contributes no version evidence.
    return undefined
  }
}
