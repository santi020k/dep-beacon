import {
  type DependencyAnalysis, type DependencyEntry, formatAgentBrief, lockfileUpdate, parseManifest, type TextPosition
} from '@santi020k/dep-beacon-core'

import * as vscode from 'vscode'

import { resolvedUpdateActions, reviewGroups, reviewSignal } from './presentation.js'

export interface DependencyUpdateTarget {
  dependencyId: string
  range: { end: TextPosition, start: TextPosition }
  spec: string
  uri: string
  version: number
}

type Manifest = Pick<vscode.TextDocument, 'fileName' | 'getText' | 'isClosed' | 'uri' | 'version'>

export const dependencyTarget = (
  document: Pick<Manifest, 'uri' | 'version'>, dependency: DependencyEntry
): DependencyUpdateTarget => ({
  dependencyId: dependency.id,
  range: { end: dependency.specRange.endPosition, start: dependency.specRange.startPosition },
  spec: dependency.spec,
  uri: document.uri.toString(),
  version: document.version
})

export const isCurrentTarget = (document: Manifest, target: DependencyUpdateTarget): boolean => {
  if (document.isClosed || document.version !== target.version || document.uri.toString() !== target.uri) return false

  // A closed and reopened file can reuse a version number and a range with the same spec.
  const manifest = parseManifest(document.fileName, document.getText())
  const { start, end } = target.range

  return !manifest.errors.length && manifest.dependencies.some(({ id, spec, specRange }) => (
    id === target.dependencyId && spec === target.spec &&
    specRange.startPosition.line === start.line && specRange.startPosition.character === start.character &&
    specRange.endPosition.line === end.line && specRange.endPosition.character === end.character
  ))
}

type GetTarget = (analysis: DependencyAnalysis) => DependencyUpdateTarget | undefined

export type ReviewAction =
  | { type: 'copy', analysis?: DependencyAnalysis } |
  { type: 'plan' | 'summary', analysis?: DependencyAnalysis } |
  { type: 'reveal', analysis: DependencyAnalysis } |
  { type: 'update', target: DependencyUpdateTarget, targetSpec: string } |
  { type: 'verify' }

interface ReviewItem extends vscode.QuickPickItem {
  action?: ReviewAction
  analysis?: DependencyAnalysis
}

// Quick Pick treats $(...) as icons, including in metadata from the manifest.
const plainText = (value: string): string => value.replaceAll('$(', '\\$(').replaceAll(/\s+/gu, ' ')
const separator = (label: string): ReviewItem => ({ kind: vscode.QuickPickItemKind.Separator, label })

const versionSummary = (analysis: DependencyAnalysis): string | undefined => {
  const { lockedVersion, targets, status } = analysis
  const current = lockedVersion ?? targets.current
  const { latest } = targets

  if (status === 'up-to-date' && lockfileUpdate(analysis)) return [lockedVersion, targets.current].join(' → ')

  return status === 'outdated' && current && latest && current !== latest ? `${current} → ${latest}` : current
}

const dependencyItems = (analyses: readonly DependencyAnalysis[]): ReviewItem[] => {
  const groups = new Map<string, ReviewItem[]>()

  for (const analysis of analyses) {
    const { dependency } = analysis
    const { group, icon, label } = reviewSignal(analysis)
    const versions = versionSummary(analysis)
    const location = dependency.catalogName ? `${dependency.section}.${dependency.catalogName}` : dependency.section

    const details = [
      location,
      `line ${dependency.specRange.startPosition.line + 1}`,
      analysis.privatePackage && analysis.status !== 'protocol' ? 'Private' : undefined,
      analysis.lockedVersion ? `Locked ${analysis.lockedVersion}` : undefined,
      analysis.status === 'protocol' ? undefined : analysis.displaySpec,
      analysis.vulnerability?.ids.join(', ')
    ]

    const items = groups.get(group) ?? []

    items.push({
      analysis,
      description: versions ? `${label} · ${versions}` : label,
      detail: plainText(details.filter(Boolean).join(' · ')),
      label: `$(${icon}) ${plainText(dependency.packageName)}`
    })

    groups.set(group, items)
  }

  return reviewGroups.flatMap(group => {
    const items = groups.get(group)

    return items ? [separator(`${group} · ${items.length}`), ...items] : []
  })
}

const actionItems = (
  analysis: DependencyAnalysis, manifestName: string, getTarget: GetTarget, allowPlanning: boolean
): ReviewItem[] => {
  const items: ReviewItem[] = [
    {
      action: { analysis, type: 'reveal' },
      description: `Line ${analysis.dependency.specRange.startPosition.line + 1} · ${analysis.dependency.section}`,
      label: `$(go-to-file) Reveal in ${manifestName}`
    },
    {
      action: { analysis, type: 'copy' },
      description: 'This dependency only',
      label: '$(copy) Copy Agent Brief'
    },
    {
      action: { analysis, type: 'summary' },
      description: 'Local review · no model required',
      label: '$(checklist) Plan Updates'
    }
  ]

  if (allowPlanning) {
    items.push({
      action: { analysis, type: 'plan' },
      description: 'This dependency only',
      label: '$(sparkle) Plan Updates with AI'
    })
  }

  const target = getTarget(analysis)

  if (!target) return items

  const updates = resolvedUpdateActions(analysis, target.spec)

  if (updates.length) {
    const file = vscode.workspace.asRelativePath(vscode.Uri.parse(target.uri), false)

    items.push(separator(`Update in ${plainText(file)}`))

    for (const update of updates) {
      items.push({
        action: { target, targetSpec: update.targetSpec, type: 'update' },
        description: plainText(`${target.spec} → ${update.targetSpec}`),
        label: `$(arrow-up) ${update.title}`
      })
    }
  }

  return items
}

export const selectReviewAction = async (
  analyses: readonly DependencyAnalysis[],
  manifestName: string,
  getTarget: GetTarget,
  allowPlanning = false,
  canVerify = false
): Promise<ReviewAction | undefined> => {
  const items = dependencyItems(analyses)
  const picker = vscode.window.createQuickPick<ReviewItem>()
  const copy = { iconPath: new vscode.ThemeIcon('copy'), tooltip: `Copy Agent Brief for all of ${manifestName}` }
  const plan = { iconPath: new vscode.ThemeIcon('sparkle'), tooltip: `Plan Updates with AI for all of ${manifestName}` }
  const summary = { iconPath: new vscode.ThemeIcon('checklist'), tooltip: 'Plan Updates locally' }
  const verify = { iconPath: new vscode.ThemeIcon('verified'), tooltip: 'Verify Updates against the previous review' }
  let filter = ''
  let selected: ReviewItem | undefined

  const showList = () => {
    picker.title = `Dep Beacon · ${manifestName} · ${analyses.length} ${analyses.length === 1 ? 'dependency' : 'dependencies'}`

    picker.placeholder = 'Filter by package, status, or section'

    picker.buttons = [copy, ...(allowPlanning ? [plan] : []), summary, ...(canVerify ? [verify] : [])]

    picker.items = items

    picker.value = filter

    if (selected) picker.activeItems = [selected]
  }

  picker.matchOnDescription = true

  picker.matchOnDetail = true

  try {
    return await new Promise<ReviewAction | undefined>(resolve => {
      picker.onDidHide(() => {
        resolve(undefined)
      })

      picker.onDidTriggerButton(button => {
        if (button === vscode.QuickInputButtons.Back) showList()
        else if (button === copy) resolve({ type: 'copy' })
        else if (button === plan) resolve({ type: 'plan' })
        else if (button === summary) resolve({ type: 'summary' })
        else if (button === verify) resolve({ type: 'verify' })
      })

      picker.onDidAccept(() => {
        const item = picker.selectedItems[0]

        if (item?.action) {
          resolve(item.action)

          return
        }

        if (!item?.analysis) return

        selected = item

        filter = picker.value

        picker.title = `Dep Beacon · ${plainText(item.analysis.dependency.packageName)} · ${item.description ?? ''}`

        picker.placeholder = 'Choose an action'

        picker.buttons = [vscode.QuickInputButtons.Back]

        picker.value = ''

        picker.items = actionItems(item.analysis, manifestName, getTarget, allowPlanning)
      })

      showList()

      picker.show()
    })
  } finally {
    picker.dispose()
  }
}

export const copyAgentBrief = async (
  analyses: readonly DependencyAnalysis[], manifestName: string
): Promise<boolean> => {
  const brief = formatAgentBrief(analyses, manifestName)

  try {
    await vscode.env.clipboard.writeText(brief)
  } catch {
    await vscode.window.showErrorMessage('Dep Beacon could not write the agent brief to the clipboard.')

    return false
  }

  const [entry] = analyses
  const subject = analyses.length === 1 && !entry?.privatePackage ? entry?.dependency.packageName : manifestName

  vscode.window.setStatusBarMessage(`$(check) Agent brief copied for ${plainText(subject ?? manifestName)}`, 4000)

  return true
}
