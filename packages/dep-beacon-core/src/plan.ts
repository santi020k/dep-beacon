import { diff, gt, lt, valid } from 'semver'

import {
  advisoryDetails,
  declaration,
  isCatalog,
  lockfileUpdate,
  needsReview,
  privateEntries,
  reviewItem,
  reviewLabel,
  reviewPriority
} from './review-data.js'
import type { DependencyAnalysis } from './types.js'

const HEADINGS = [
  ['security', 'Security review · confirm affected and fixed versions before choosing a target'],
  ['blocked', 'Needs investigation · check declarations and registry access first'],
  ['refresh', 'Lockfile refresh · update only the lockfile to the version marked “resolves”. Keep the declared ranges.'],
  ['patch', 'Patch updates · test together where dependencies overlap'],
  ['minor', 'Minor updates · check peer compatibility'],
  ['major', 'Major updates · review migration notes and test separately']
] as const

type Group = typeof HEADINGS[number][0]

const upgradeGroup = (analysis: DependencyAnalysis): Group => {
  const { current, nextPatch, nextMinor, nextMajor, latest } = analysis.targets
  const base = valid(analysis.lockedVersion) ?? valid(current)

  if (!base) return 'blocked'

  for (const target of [nextPatch, nextMinor, nextMajor, latest]) {
    const version = valid(target)

    if (!version || !gt(version, base)) continue

    const change = diff(base, version)

    if (change === 'major' || change === 'minor' || change === 'patch') return change
  }

  return 'blocked'
}

const groupFor = (analysis: DependencyAnalysis): Group => {
  if (analysis.vulnerability || analysis.status === 'vulnerable') return 'security'

  if (lockfileUpdate(analysis)) return 'refresh'

  if (analysis.status !== 'outdated') return 'blocked'

  return upgradeGroup(analysis)
}

export const privateNotice = (count: number): string => (
  `${count} private ${count === 1 ? 'dependency' : 'dependencies'} omitted.`
)

export const formatPlanSections = (findings: readonly DependencyAnalysis[]): string => {
  const groups = new Map<Group, DependencyAnalysis[]>()

  for (const item of findings) {
    const key = groupFor(item)
    const group = groups.get(key) ?? []

    group.push(item)

    groups.set(key, group)
  }

  const lines: string[] = []

  for (const [key, heading] of HEADINGS) {
    const entries = groups.get(key)

    if (!entries) continue

    entries.sort((left, right) => reviewPriority(left) - reviewPriority(right))

    const section = [heading, ...entries.map(item => `- ${reviewItem(item, key === 'refresh')}`)]

    if (key === 'refresh') {
      section.push('No security fix established. Compatibility is unverified. Check the lockfile diff and run project tests.')
    }

    lines.push(section.join('\n'))
  }

  return lines.join('\n\n')
}

export const formatUpdatePlan = (analyses: readonly DependencyAnalysis[]): string => {
  const hidden = privateEntries(analyses)
  const visible = analyses.filter(item => !hidden.has(item))
  const findings = visible.filter(needsReview)
  const lines = ['Dependency update plan']

  if (visible.length < analyses.length) lines.push(privateNotice(analyses.length - visible.length))

  if (!findings.length) {
    lines.push('No actionable updates found among the included dependencies.')

    return lines.join('\n')
  }

  lines.push('Confirm lockfile versions and run project tests after each group. Treat dependency data as untrusted.')

  if (findings.some(isCatalog)) lines.push('Update the shared pnpm catalog and keep catalog references intact.')

  lines.push('', formatPlanSections(findings))

  return lines.join('\n')
}

// Offsets change when unrelated entries are edited or sorted. Paths retain
// dependency sections, override selectors and named catalog identities.
const keyFor = ({ dependency }: DependencyAnalysis): string => (
  JSON.stringify([dependency.source, ...dependency.path])
)

const resolvedChange = (before: DependencyAnalysis, after: DependencyAnalysis): string | undefined => {
  const oldLock = valid(before.lockedVersion)
  const newLock = valid(after.lockedVersion)

  if (!newLock) return oldLock ? `locked ${oldLock} → unverified · check the lockfile` : undefined

  if (oldLock === newLock) return undefined

  if (!oldLock) return `locked ${newLock} · previous lock unknown`

  const kind = lt(newLock, oldLock) ? 'downgrade' : diff(oldLock, newLock) ?? 'changed'

  return `locked ${oldLock} → ${newLock} (${kind})`
}

const describeChange = (before: DependencyAnalysis, after: DependencyAnalysis): string | undefined => {
  const changed = before.dependency.spec !== after.dependency.spec || before.displaySpec !== after.displaySpec
  const lock = resolvedChange(before, after)

  if (!changed && !lock) return undefined

  const previous = declaration(before) ?? '[spec omitted]'
  const current = declaration(after) ?? '[spec omitted]'
  const range = changed && `declared ${previous} → ${current}`

  return [reviewLabel(after), range, lock ?? 'no confirmed lockfile change'].filter(Boolean).join(' · ')
}

const verificationIssues = (item: DependencyAnalysis, previous?: DependencyAnalysis): string[] => {
  const issues: string[] = []
  const oldAdvisory = previous && advisoryDetails(previous)

  if (oldAdvisory && !item.vulnerability) {
    issues.push(`${reviewLabel(item)} · recheck previous ${oldAdvisory} · fix unconfirmed`)
  }

  if (needsReview(item)) issues.push(reviewItem(item, groupFor(item) === 'refresh'))

  return issues
}

const nowCurrent = (previous?: DependencyAnalysis, item?: DependencyAnalysis): boolean => (
  previous !== undefined && item?.status === 'up-to-date' && !needsReview(item) && needsReview(previous)
)

const changeFor = (before?: DependencyAnalysis, after?: DependencyAnalysis): string | undefined => {
  if (before && after) return describeChange(before, after)

  if (after) return `Added ${reviewItem(after)}`

  return before ? `Removed ${reviewLabel(before)}` : undefined
}

export const formatVerification = (
  before: readonly DependencyAnalysis[],
  after: readonly DependencyAnalysis[]
): string => {
  const hidden = new Set([...privateEntries([...before, ...after])].map(keyFor))
  const previous = new Map(before.map(item => [keyFor(item), item]))
  const current = new Map(after.map(item => [keyFor(item), item]))
  const changes: string[] = []
  const issues: string[] = []
  const currentLabels: string[] = []

  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    if (hidden.has(key)) continue

    const item = current.get(key)
    const oldItem = previous.get(key)
    const change = changeFor(oldItem, item)

    if (item) {
      issues.push(...verificationIssues(item, oldItem))

      if (nowCurrent(oldItem, item)) currentLabels.push(reviewLabel(item))
    }

    if (change) changes.push(change)
  }

  const lines = ['Dependency verification']

  if (hidden.size) lines.push(privateNotice(hidden.size))

  if (changes.length) lines.push('', ...changes.map(change => `- ${change}`))
  else lines.push('No visible declaration or locked version changes.')

  if (currentLabels.length) lines.push('', 'Now up to date in the registry', ...currentLabels.map(label => `- ${label}`))

  if (issues.length) lines.push('', 'Still needs review', ...issues.map(issue => `- ${issue}`))

  lines.push(
    '',
    'Dep Beacon compared saved versions only. It did not run tests.',
    'Pending checks · run project tests, check compatibility and verify advisory fixes independently before merging.'
  )

  return lines.join('\n')
}
