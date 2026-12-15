import { gt, major, valid, validRange } from 'semver'

import { isNpmPackageName, stripNpmAlias } from './package-name.js'
import type { DependencyAnalysis, Severity } from './types.js'

const ADVISORY_PRIORITY: Record<Severity, number> = {
  critical: 0, high: 1, low: 3, medium: 2, none: 4, unknown: 4
}

export const isCatalog = ({ dependency }: DependencyAnalysis): boolean => (
  dependency.spec.startsWith('catalog:') || dependency.section === 'catalog' || dependency.section === 'catalogs'
)

export const unresolvedCatalog = ({ dependency, displaySpec, status }: DependencyAnalysis): boolean => (
  status === 'protocol' && dependency.spec.startsWith('catalog:') && displaySpec === dependency.spec
)

// Render only known fields. A raw spec, registry error or advisory description can
// contain credentials, local paths, terminal escapes or instructions for an agent.
export const packageName = (name: string): string | undefined => isNpmPackageName(name) ? name : undefined

const catalogName = (name: string): string => /^[a-z0-9_-]{1,80}$/iu.test(name) ? name : 'unnamed'

const declaredRange = (raw: string): string | undefined => {
  if (raw.length > 256) return undefined

  const spec = raw.trim()

  if (!/^[a-z0-9@./:~^*+=<>| -]+$/iu.test(spec)) return undefined

  const alias = stripNpmAlias('', spec)

  if (spec.startsWith('npm:') && !packageName(alias.packageName)) return undefined

  if (!alias.spec || (!validRange(alias.spec) && !/^(?:latest|next|alpha|beta|rc|canary)$/u.test(alias.spec))) {
    return undefined
  }

  return spec
}

const referencedNames = ({ dependency, displaySpec }: DependencyAnalysis): string[] => {
  const { packageName: name, spec } = dependency
  const catalog = spec.startsWith('catalog:') && displaySpec.startsWith(`${spec} (`)
  const target = stripNpmAlias(name, catalog ? displaySpec.slice(spec.length + 2, -1) : spec)

  return [name.toLowerCase(), target.packageName.toLowerCase()]
}

// A dependency can move between sections, be renamed, or change its alias.
// Apply privacy to every occurrence of the declared and underlying names.
export const privateEntries = (items: readonly DependencyAnalysis[]): Set<DependencyAnalysis> => {
  const names = new Set(items.filter(item => item.privatePackage).flatMap(referencedNames))

  return new Set(items.filter(item => referencedNames(item).some(name => names.has(name))))
}

export const declaration = ({ dependency, displaySpec }: DependencyAnalysis): string | undefined => {
  const { spec } = dependency

  if (!spec.startsWith('catalog:')) return declaredRange(spec)

  const catalog = spec === 'catalog:' ? spec : `catalog:${catalogName(spec.slice('catalog:'.length))}`
  const prefix = `${spec} (`

  const range = displaySpec.startsWith(prefix) && displaySpec.endsWith(')') ?
    declaredRange(displaySpec.slice(prefix.length, -1)) :
    undefined

  return range ? `${catalog} (${range})` : catalog
}

export const advisoryDetails = ({ vulnerability }: DependencyAnalysis): string | undefined => {
  if (!vulnerability) return undefined

  const ids = vulnerability.ids.filter(id => /^[a-z0-9][a-z0-9._-]{0,99}$/iu.test(id))

  return `OSV ${vulnerability.severity} severity${ids.length ? ` · ${ids.join(', ')}` : ''}`
}

export const candidates = ({ isLatestSatisfied, lockedVersion, targets }: DependencyAnalysis): string[] => {
  const current = valid(targets.current)
  const latest = valid(targets.latest)
  const locked = valid(lockedVersion)
  const versions = new Map<string, string>()

  const add = (kind: string, version: string | undefined): void => {
    const value = valid(version)

    if (!value || (current && !gt(value, current)) || (locked && !gt(value, locked)) || versions.has(value)) return

    versions.set(value, kind)
  }

  if (isLatestSatisfied) return []

  add('patch', targets.nextPatch)

  add('minor', targets.nextMinor)

  add('major', targets.nextMajor)

  add('latest', targets.latest)

  return [...versions].map(([version, kind]) => (
    `${kind} ${version}${version === latest && kind !== 'latest' ? ' (latest)' : ''}`
  ))
}

export const reviewPriority = (analysis: DependencyAnalysis): number => {
  if (analysis.vulnerability) return ADVISORY_PRIORITY[analysis.vulnerability.severity]

  if (analysis.status === 'vulnerable') return 4

  return analysis.status === 'outdated' ? 6 : 5
}

export const reviewLabel = ({ dependency }: DependencyAnalysis): string => {
  const name = packageName(dependency.packageName) ?? '[name omitted]'
  const source = dependency.catalogName ? `catalogs.${catalogName(dependency.catalogName)}` : dependency.section

  return `${name} (${source})`
}

export const lockfileUpdate = (analysis: DependencyAnalysis): boolean => {
  const locked = valid(analysis.lockedVersion)
  const current = valid(analysis.targets.current)

  return Boolean(analysis.exists && current && locked && gt(current, locked))
}

const reviewTargets = (analysis: DependencyAnalysis, lockOnly: boolean): string[] => {
  if (!lockOnly) return candidates(analysis)

  const locked = valid(analysis.lockedVersion)
  const match = valid(analysis.targets.current)

  return locked && match && major(match) > major(locked) ? ['major upgrade within range · review migration notes'] : []
}

const reviewState = (analysis: DependencyAnalysis, lockOnly: boolean): string => {
  if (unresolvedCatalog(analysis)) return 'unresolved catalog'

  if (lockOnly || (analysis.status === 'up-to-date' && lockfileUpdate(analysis))) return 'lockfile update available'

  return analysis.status === 'protocol' ? 'managed outside npm' : analysis.status
}

export const reviewItem = (analysis: DependencyAnalysis, lockOnly = false): string => {
  const { targets } = analysis
  const range = declaration(analysis)
  const locked = valid(analysis.lockedVersion)
  const current = valid(targets.current)

  return [
    reviewLabel(analysis),
    reviewState(analysis, lockOnly),
    advisoryDetails(analysis),
    range && `declared ${range}`,
    locked && `locked ${locked}`,
    current && current !== locked && `${analysis.exists ? 'resolves' : 'candidate'} ${current}`,
    ...reviewTargets(analysis, lockOnly)
  ].filter(Boolean).join(' · ')
}

export const needsReview = (analysis: DependencyAnalysis): boolean => (
  analysis.vulnerability !== undefined || unresolvedCatalog(analysis) || lockfileUpdate(analysis) ||
  (analysis.status !== 'up-to-date' && analysis.status !== 'protocol')
)
