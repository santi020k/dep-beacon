import { Buffer } from 'node:buffer'

import {
  createTargetSpec,
  type DependencyAnalysis,
  type DependencyEntry,
  formatDependencyHint,
  formatDependencyHover,
  isHighRiskSeverity
} from '@santi020k/dep-beacon-core'

import reviewSkill from '../skills/dep-beacon/SKILL.md?raw'

export type BeaconDiagnosticSeverity = 'error' | 'information' | 'warning'
export type BulkUpdateStrategy = 'compatible' | 'latest'

export interface DiagnosticOptions {
  showUpdates?: boolean
}

export interface UpdateTarget {
  kind: 'latest' | 'major' | 'minor' | 'patch'
  spec: string
  title: string
}

const STATIC_DIAGNOSTIC_SEVERITIES: Record<
  Exclude<DependencyAnalysis['status'], 'outdated' | 'vulnerable'>,
  BeaconDiagnosticSeverity | undefined
> = {
  invalid: 'error',
  missing: 'error',
  protocol: undefined,
  unavailable: 'warning',
  'up-to-date': undefined
}

export const diagnosticSeverity = (
  analysis: DependencyAnalysis,
  { showUpdates = true }: DiagnosticOptions = {}
): BeaconDiagnosticSeverity | undefined => {
  if (analysis.status === 'outdated') return showUpdates ? 'warning' : undefined

  if (analysis.status === 'vulnerable') {
    return isHighRiskSeverity(analysis.vulnerability?.severity) ? 'error' : 'warning'
  }

  return STATIC_DIAGNOSTIC_SEVERITIES[analysis.status]
}

export const statusTitle = formatDependencyHint
export const inlayHintLabel = formatDependencyHint

type DiagnosticMessageBuilder = (analysis: DependencyAnalysis) => string

const defaultDiagnosticMessage: DiagnosticMessageBuilder = analysis => `${analysis.dependency.packageName}: ${analysis.message}`

const outdatedDiagnosticMessage: DiagnosticMessageBuilder = analysis => {
  const packageName = analysis.dependency.packageName
  const current = analysis.lockedVersion ?? analysis.targets.current
  const latest = analysis.targets.latest

  return current && latest ?
    `Update available: ${packageName} ${current} → ${latest}.` :
    defaultDiagnosticMessage(analysis)
}

const vulnerableDiagnosticMessage: DiagnosticMessageBuilder = analysis => {
  const packageName = analysis.dependency.packageName
  const current = analysis.lockedVersion ?? analysis.targets.current
  const latest = analysis.targets.latest
  const severity = (analysis.vulnerability?.severity ?? 'known').toUpperCase()
  const version = current ? `@${current}` : ''
  const ids = analysis.vulnerability?.ids.join(', ')
  const update = latest && latest !== current ? ` Update target: ${latest}.` : ''

  return `Security · ${severity}: ${packageName}${version}${ids ? ` · ${ids}` : ''}.${update}`
}

const DIAGNOSTIC_MESSAGES: Record<DependencyAnalysis['status'], DiagnosticMessageBuilder> = {
  invalid: defaultDiagnosticMessage,
  missing: defaultDiagnosticMessage,
  outdated: outdatedDiagnosticMessage,
  protocol: defaultDiagnosticMessage,
  unavailable: defaultDiagnosticMessage,
  'up-to-date': defaultDiagnosticMessage,
  vulnerable: vulnerableDiagnosticMessage
}

export const diagnosticMessage = (analysis: DependencyAnalysis): string => (
  DIAGNOSTIC_MESSAGES[analysis.status](analysis)
)

export const editSpec = (dependency: DependencyEntry, targetSpec: string): string => dependency.source === 'package-json' ? JSON.stringify(targetSpec) : targetSpec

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

const skillUrl = `zed://skill?data=${Buffer.from(reviewSkill, 'utf8').toString('base64url')}`

// Inlay hints are sent for every dependency at once. Only embed the full skill on hover.
export const hintMarkdown = (analysis: DependencyAnalysis): string => formatDependencyHover(analysis, 'Zed')

export const hoverMarkdown = (analysis: DependencyAnalysis): string => (
  `${hintMarkdown(analysis)}\n\nZed Agent · \`/dep-beacon-review\` · [Open skill in Zed](${skillUrl})`
)

export const updateTargets = (
  analysis: DependencyAnalysis,
  editableSpec = analysis.dependency.spec
): UpdateTarget[] => {
  if (editableSpec.startsWith('catalog:')) return []

  const currentSpec = editableSpec.trim()
  const seen = new Set<string>()
  const targets: UpdateTarget[] = []

  const add = (kind: UpdateTarget['kind'], label: string, version: string | undefined): void => {
    if (!version) return

    const targetSpec = createTargetSpec(editableSpec, version)

    if (targetSpec === currentSpec || seen.has(targetSpec)) return

    seen.add(targetSpec)

    targets.push({ kind, spec: targetSpec, title: `Update ${analysis.dependency.packageName} to ${label} (${targetSpec})` })
  }

  add('patch', 'patch', analysis.targets.nextPatch)

  add('minor', 'minor', analysis.targets.nextMinor)

  add('major', 'major', analysis.targets.nextMajor)

  add('latest', 'latest', analysis.targets.latest)

  return targets
}
