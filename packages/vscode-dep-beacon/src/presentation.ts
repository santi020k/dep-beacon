import { createTargetSpec, type DependencyAnalysis, isHighRiskSeverity, lockfileUpdate } from '@santi020k/dep-beacon-core'

export type BulkUpdateStrategy = 'compatible' | 'latest'
export type DecorationTone = 'green' | 'muted' | 'orange' | 'red' | 'yellow'

export interface UpdateAction {
  kind: 'latest' | 'major' | 'minor' | 'patch'
  title: string
  version: string
}

export interface ResolvedUpdateAction extends UpdateAction {
  targetSpec: string
}

export const reviewGroups = ['Security', 'Needs attention', 'Updates', 'Up to date', 'Managed'] as const

interface ReviewSignal {
  group: typeof reviewGroups[number]
  icon: string
  label: string
  tone: DecorationTone
}

const signals: Record<Exclude<DependencyAnalysis['status'], 'vulnerable'>, ReviewSignal> = {
  invalid: { group: 'Needs attention', icon: 'error', label: 'Invalid range', tone: 'red' },
  missing: { group: 'Needs attention', icon: 'error', label: 'Missing package or version', tone: 'red' },
  outdated: { group: 'Updates', icon: 'arrow-up', label: 'Update available', tone: 'yellow' },
  protocol: { group: 'Managed', icon: 'symbol-key', label: 'Managed externally', tone: 'muted' },
  unavailable: { group: 'Needs attention', icon: 'warning', label: 'Registry unavailable', tone: 'yellow' },
  'up-to-date': { group: 'Up to date', icon: 'pass', label: 'Up to date', tone: 'green' }
}

const advisorySignal = (analysis: DependencyAnalysis): ReviewSignal => {
  const severity = analysis.vulnerability?.severity

  return {
    group: 'Security',
    icon: 'shield',
    label: `Security · ${severity ?? 'unknown'} risk`,
    tone: isHighRiskSeverity(severity) ? 'red' : 'orange'
  }
}

export const reviewSignal = (analysis: DependencyAnalysis): ReviewSignal => {
  const { dependency, displaySpec, status } = analysis

  if (analysis.privatePackage && status === 'protocol') {
    return { group: 'Managed', icon: 'lock', label: 'Private · lookups skipped', tone: 'muted' }
  }

  if (status === 'vulnerable' || analysis.vulnerability) return advisorySignal(analysis)

  if (status === 'up-to-date' && lockfileUpdate(analysis)) {
    return { group: 'Updates', icon: 'sync', label: 'Lockfile refresh', tone: 'yellow' }
  }

  if (status === 'protocol' && dependency.spec.startsWith('catalog:') && displaySpec === dependency.spec) {
    return { group: 'Needs attention', icon: 'warning', label: 'Unresolved catalog', tone: 'yellow' }
  }

  return signals[status]
}

export const bulkUpdateSpec = (
  analysis: DependencyAnalysis,
  editableSpec: string,
  strategy: BulkUpdateStrategy
): string | undefined => {
  if (analysis.status !== 'outdated' && analysis.status !== 'vulnerable') return undefined

  const version = strategy === 'latest' ?
    analysis.targets.latest :
    analysis.targets.nextMinor ?? analysis.targets.nextPatch

  if (!version) return undefined

  const targetSpec = createTargetSpec(editableSpec, version)

  return targetSpec === editableSpec.trim() ? undefined : targetSpec
}

const updateActionsForSpec = (analysis: DependencyAnalysis, spec: string): UpdateAction[] => {
  const currentSpec = spec.trim()
  const seen = new Set<string>()
  const actions: UpdateAction[] = []

  const push = (kind: UpdateAction['kind'], title: string, version: string | undefined): void => {
    if (!version) return

    const targetSpec = createTargetSpec(spec, version)

    if (targetSpec === currentSpec || seen.has(targetSpec)) return

    seen.add(targetSpec)

    actions.push({ kind, title, version })
  }

  push('patch', 'Patch', analysis.targets.nextPatch)

  push('minor', 'Minor', analysis.targets.nextMinor)

  push('major', 'Major', analysis.targets.nextMajor)

  push('latest', 'Latest', analysis.targets.latest)

  return actions
}

export const updateActions = (analysis: DependencyAnalysis): UpdateAction[] => {
  if (analysis.dependency.spec.startsWith('catalog:')) return []

  return updateActionsForSpec(analysis, analysis.dependency.spec)
}

export const resolvedUpdateActions = (analysis: DependencyAnalysis, spec?: string): ResolvedUpdateAction[] => {
  if (spec === undefined && analysis.dependency.spec.startsWith('catalog:')) return []

  const currentSpec = spec ?? analysis.dependency.spec

  return updateActionsForSpec(analysis, currentSpec).map(action => ({
    ...action,
    targetSpec: createTargetSpec(currentSpec, action.version)
  }))
}
