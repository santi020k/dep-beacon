import {
  clean,
  compare,
  gt,
  major,
  maxSatisfying,
  minor,
  minVersion,
  parse,
  prerelease,
  satisfies,
  valid,
  validRange
} from 'semver'

import { resolveCatalogSpec } from './catalogs.js'
import { isUnsupportedProtocol, stripNpmAlias } from './package-name.js'
import type {
  CatalogSnapshot,
  DependencyEntry,
  DependencyStatus,
  DependencyUpdateTargets,
  NpmPackageMetadata,
  Severity,
  VulnerabilitySummary
} from './types.js'

export interface NormalizedDependencySpec {
  displaySpec: string
  packageName: string
  protocol?: 'catalog' | 'unsupported'
  spec: string
}

const VERSION_PREFIX_PATTERN = /^(?<prefix>[\^~>=< ]*)\d/u

export const normalizeDependencySpec = (
  dependency: DependencyEntry,
  catalogSnapshot?: CatalogSnapshot
): NormalizedDependencySpec => {
  const isCatalog = dependency.spec.startsWith('catalog:')

  const catalogSpec = isCatalog ?
    resolveCatalogSpec(catalogSnapshot, dependency.packageName, dependency.spec) :
    undefined

  const spec = catalogSpec ?? dependency.spec
  const displaySpec = catalogSpec ? `${dependency.spec} (${catalogSpec})` : dependency.spec

  if (isUnsupportedProtocol(spec)) {
    return {
      displaySpec,
      packageName: dependency.packageName,
      protocol: 'unsupported',
      spec
    }
  }

  const alias = stripNpmAlias(dependency.packageName, spec)

  return {
    displaySpec,
    packageName: alias.packageName,
    protocol: isCatalog ? 'catalog' : undefined,
    spec: alias.spec
  }
}

export const isHighRiskSeverity = (severity: Severity | undefined): boolean => severity === 'critical' || severity === 'high'

export const hasModerateRiskSeverity = (severity: Severity | undefined): boolean => severity === 'medium' || severity === 'low'

export const versionCandidates = (metadata: NpmPackageMetadata, includePrerelease: boolean): string[] => (
  metadata.versions
    .filter(version => valid(version))
    .filter(version => includePrerelease || prerelease(version) === null)
    .sort(compare)
)

const maxVersion = (versions: readonly string[]): string | undefined => versions.at(-1)

const distTagVersion = (metadata: NpmPackageMetadata, tag: string, includePrerelease: boolean): string | undefined => {
  const version = metadata.distTags[tag]

  if (!version || !valid(version)) return undefined

  if (!includePrerelease && prerelease(version) !== null) return undefined

  return version
}

export const getLatestVersion = (metadata: NpmPackageMetadata, includePrerelease: boolean): string | undefined => distTagVersion(metadata, includePrerelease ? 'next' : 'latest', includePrerelease) ??
  distTagVersion(metadata, 'latest', includePrerelease) ??
  maxVersion(versionCandidates(metadata, includePrerelease))

const firstHigherMinor = (versions: readonly string[], baseVersion: string): string | undefined => {
  const baseMajor = major(baseVersion)
  const baseMinor = minor(baseVersion)

  const higher = versions.filter(version => major(version) === baseMajor &&
    minor(version) > baseMinor &&
    gt(version, baseVersion))

  const nextMinor = higher.map(version => minor(version)).sort((left, right) => left - right).at(0)

  if (typeof nextMinor !== 'number') return undefined

  return maxVersion(higher.filter(version => minor(version) === nextMinor))
}

const firstHigherMajor = (versions: readonly string[], baseVersion: string): string | undefined => {
  const baseMajor = major(baseVersion)
  const higher = versions.filter(version => major(version) > baseMajor && gt(version, baseVersion))
  const nextMajor = higher.map(version => major(version)).sort((left, right) => left - right).at(0)

  if (typeof nextMajor !== 'number') return undefined

  return maxVersion(higher.filter(version => major(version) === nextMajor))
}

const highestPatch = (versions: readonly string[], baseVersion: string): string | undefined => (
  maxVersion(versions.filter(version => major(version) === major(baseVersion) &&
    minor(version) === minor(baseVersion) &&
    gt(version, baseVersion)))
)

const isConcreteSpec = (spec: string): boolean => /^[\^~]?\d/u.test(spec.trim())

const safeMinVersion = (spec: string): string | undefined => {
  try {
    return minVersion(spec)?.version
  } catch {
    return undefined
  }
}

const distTagSpecVersion = (spec: string, metadata: NpmPackageMetadata): string | undefined => {
  const version = metadata.distTags[spec.trim()]

  return version && valid(version) ? version : undefined
}

export const getVersionPrefix = (spec: string): string => {
  const prefix = VERSION_PREFIX_PATTERN.exec(spec.trim())?.groups?.prefix?.trim()

  if (prefix === '^' || prefix === '~') return prefix

  return ''
}

export const createTargetSpec = (currentSpec: string, targetVersion: string): string => {
  const normalized = currentSpec.trim()
  const alias = stripNpmAlias('', normalized)
  const target = `${getVersionPrefix(alias.spec)}${targetVersion}`

  return normalized.startsWith('npm:') ? `npm:${alias.packageName}@${target}` : target
}

export const computeUpdateTargets = (
  spec: string,
  metadata: NpmPackageMetadata,
  includePrerelease: boolean
): DependencyUpdateTargets => {
  const range = validRange(spec)
  const candidates = versionCandidates(metadata, includePrerelease)
  const floor = valid(spec) ?? distTagSpecVersion(spec, metadata) ?? safeMinVersion(spec)
  const current = range ? maxSatisfying(candidates, range, { includePrerelease }) ?? floor : floor

  if (!current) return {}

  return {
    current,
    latest: getLatestVersion(metadata, includePrerelease),
    nextMajor: firstHigherMajor(candidates, current),
    nextMinor: firstHigherMinor(candidates, current),
    nextPatch: highestPatch(candidates, current)
  }
}

// OSV can confirm an advisory ID even when its severity lookup fails.
const hasAdvisory = (summary: VulnerabilitySummary): boolean => (
  hasModerateRiskSeverity(summary.severity) || (summary.severity === 'unknown' && summary.ids.length > 0)
)

export const getDependencyStatus = (
  args: {
    exists: boolean
    isLatestSatisfied: boolean
    statusBeforeVulnerability: DependencyStatus
    vulnerability?: VulnerabilitySummary
  }
): DependencyStatus => {
  if (args.vulnerability && isHighRiskSeverity(args.vulnerability.severity)) return 'vulnerable'

  if (args.statusBeforeVulnerability === 'invalid' ||
    args.statusBeforeVulnerability === 'missing' ||
    args.statusBeforeVulnerability === 'unavailable') return args.statusBeforeVulnerability

  if (args.vulnerability && hasAdvisory(args.vulnerability)) return 'vulnerable'

  if (!args.exists) return 'missing'

  return args.isLatestSatisfied ? 'up-to-date' : 'outdated'
}

export const specLooksPublished = (spec: string, metadata: NpmPackageMetadata): boolean => {
  const floor = clean(spec) ?? distTagSpecVersion(spec, metadata) ?? safeMinVersion(spec)

  if (!floor || !isConcreteSpec(spec)) return true

  return metadata.versions.includes(floor)
}

export const specSatisfiesLatest = (
  spec: string,
  latest: string | undefined,
  includePrerelease: boolean,
  metadata?: NpmPackageMetadata
): boolean => {
  if (!latest) return false

  if (validRange(spec)) return satisfies(latest, spec, { includePrerelease })

  return distTagSpecVersion(spec, metadata ?? { distTags: {}, name: '', versions: [] }) === latest
}

export const parseValidVersion = (version: string): string | undefined => parse(version)?.version

export const getInvalidSpecMessage = (spec: string): string => `The version range "${spec}" is not a valid semver range.`
