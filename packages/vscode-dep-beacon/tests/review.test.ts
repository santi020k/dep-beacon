import { type DependencyAnalysis, formatAgentBrief, parseManifest } from '@santi020k/dep-beacon-core'

import { beforeEach, describe, expect, test, vi } from 'vitest'
import { type QuickInputButton, type QuickPickItem, QuickPickItemKind, Uri } from 'vscode'

import { copyAgentBrief, dependencyTarget, isCurrentTarget, selectReviewAction } from '../src/review.js'

const host = vi.hoisted(() => ({
  createQuickPick: vi.fn(),
  setStatusBarMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  writeText: vi.fn()
}))

vi.mock('vscode', () => ({
  env: { clipboard: { writeText: host.writeText } },
  QuickInputButtons: { Back: { tooltip: 'Back' } },
  QuickPickItemKind: { Separator: -1 },
  ThemeIcon: vi.fn(),
  Uri: { parse: (uri: string) => uri },
  window: host,
  workspace: { asRelativePath: (uri: string) => uri.split('/').at(-1) }
}))

class Picker {
  activeItems: QuickPickItem[] = []
  buttons: QuickInputButton[] = []
  dispose = vi.fn()
  items: QuickPickItem[] = []
  matchOnDescription = false
  matchOnDetail = false
  onDidAccept = vi.fn<(accept: () => void) => void>()
  onDidHide = vi.fn<(hide: () => void) => void>()
  onDidTriggerButton = vi.fn<(trigger: (button: QuickInputButton) => void) => void>()
  selectedItems: QuickPickItem[] = []
  show = vi.fn()
  title = ''
  value = ''

  choose(text: string): void {
    this.selectedItems = this.items.filter(item => item.label.includes(text))

    this.onDidAccept.mock.calls[0]?.[0]()
  }

  triggerButton(index = 0): void {
    const button = this.buttons[index]

    if (button) this.onDidTriggerButton.mock.calls[0]?.[0](button)
  }
}

const sample = (name: string, status: DependencyAnalysis['status']): DependencyAnalysis => {
  const source = JSON.stringify({ dependencies: { [name]: '^1.0.0' } })
  const [dependency] = parseManifest('package.json', source).dependencies

  if (!dependency) throw new Error('Expected a dependency in the sample.')

  return {
    dependency,
    displaySpec: dependency.spec,
    exists: true,
    isLatestSatisfied: status === 'up-to-date',
    message: '',
    packageUrl: '',
    status,
    targets: { current: '1.0.1', latest: '2.0.0', nextMajor: '2.0.0' }
  }
}

const manifest = 'package.json'
let picker: Picker

beforeEach(() => {
  vi.clearAllMocks()

  picker = new Picker()

  host.createQuickPick.mockReturnValue(picker)
})

describe('review dependencies', () => {
  test('labels advisories with locked versions and surfaces compatible lockfile refreshes', async () => {
    const vulnerable = { ...sample('api', 'vulnerable'), lockedVersion: '1.0.0' }
    const refresh = { ...sample('tools', 'up-to-date'), lockedVersion: '1.0.0' }
    const result = selectReviewAction([refresh, vulnerable], manifest, () => undefined)

    expect(picker.items[1]?.description).toContain('risk · 1.0.0')
    expect(picker.items[2]?.label).toBe('Updates · 1')
    expect(picker.items[3]?.description).toBe('Lockfile refresh · 1.0.0 → 1.0.1')

    picker.onDidHide.mock.calls[0]?.[0]()
    await result
  })

  test('groups findings, supports filtering, and restores the selected package and query on Back', async () => {
    const alert = sample('server', 'vulnerable')

    alert.vulnerability = { aliases: [], ids: ['OSV-123'], severity: 'high', source: 'osv' }

    const result = selectReviewAction([sample('ui', 'up-to-date'), sample('lib', 'outdated'), alert],
      manifest,
      () => undefined)

    expect(picker.title).toContain('3 dependencies')
    const groups = picker.items.filter(item => item.kind === QuickPickItemKind.Separator)

    expect(groups.map(item => item.label)).toEqual([
      'Security · 1',
      'Updates · 1',
      'Up to date · 1'
    ])
    expect(picker.matchOnDescription).toBe(true)
    expect(picker.matchOnDetail).toBe(true)
    expect(picker.items[1]?.detail).toContain('OSV-123')
    expect(picker.items[3]?.description).toContain('1.0.1 → 2.0.0')

    picker.value = 'high'

    picker.choose('server')

    expect(picker.title).toContain('server')
    expect(picker.items).toHaveLength(3)

    picker.triggerButton()

    expect(picker.value).toBe('high')
    expect(picker.activeItems[0]?.label).toContain('server')

    picker.choose('server')

    picker.choose('Reveal in package.json')

    await expect(result).resolves.toEqual({ analysis: alert, type: 'reveal' })

    expect(picker.dispose).toHaveBeenCalledOnce()
    expect(host.writeText).not.toHaveBeenCalled()
  })

  test('uses the shared catalog target and shows the exact edit', async () => {
    const item = sample('lib', 'outdated')

    item.dependency.spec = 'catalog:prod'
    item.displaySpec = 'catalog:prod (~1.0.0)'

    const target = {
      dependencyId: 'catalogs:catalogs.prod.lib:lib:44',
      range: { end: { character: 16, line: 4 }, start: { character: 8, line: 4 } },
      spec: '~1.0.0',
      uri: 'file:///workspace/pnpm-workspace.yaml',
      version: 2
    }

    const result = selectReviewAction([item], manifest, () => target)

    picker.choose('lib')

    expect(picker.items[3]?.label).toBe('Update in pnpm-workspace.yaml')
    expect(picker.items[4]?.description).toBe('~1.0.0 → ~2.0.0')

    picker.choose('Major')

    await expect(result).resolves.toEqual({ target, targetSpec: '~2.0.0', type: 'update' })
  })

  test('supports a single-package plan and a manifest plan only when the host supports models', async () => {
    const lib = sample('lib', 'outdated')
    const items = [lib, sample('ui', 'up-to-date')]
    const selected = selectReviewAction(items, manifest, () => undefined, true)

    picker.choose('lib')

    picker.choose('Plan Updates with AI')

    await expect(selected).resolves.toEqual({ analysis: lib, type: 'plan' })

    picker = new Picker()

    host.createQuickPick.mockReturnValue(picker)

    const all = selectReviewAction(items, manifest, () => undefined, true)

    expect(picker.buttons[1]?.tooltip).toContain('all of package.json')

    picker.triggerButton(1)

    await expect(all).resolves.toEqual({ type: 'plan' })

    expect(host.writeText).not.toHaveBeenCalled()
  })

  test('offers local planning independently of AI and verification only with a previous review', async () => {
    const item = sample('lib', 'outdated')

    item.lockedVersion = '1.0.0'

    const selected = selectReviewAction([item], manifest, () => undefined)

    expect(picker.items[1]?.detail).toContain('Locked 1.0.0')
    expect(picker.buttons).toHaveLength(2)

    picker.choose('lib')
    picker.choose('Plan Updates')

    await expect(selected).resolves.toEqual({ analysis: item, type: 'summary' })

    picker = new Picker()
    host.createQuickPick.mockReturnValue(picker)

    const all = selectReviewAction([item], manifest, () => undefined)

    picker.triggerButton(1)

    await expect(all).resolves.toEqual({ type: 'summary' })

    picker = new Picker()
    host.createQuickPick.mockReturnValue(picker)

    const verify = selectReviewAction([item], manifest, () => undefined, false, true)

    expect(picker.buttons[2]?.tooltip).toContain('Verify Updates')
    picker.triggerButton(2)

    await expect(verify).resolves.toEqual({ type: 'verify' })
    expect(host.writeText).not.toHaveBeenCalled()
  })

  test('cancels without copying or exposing raw protocol credentials', async () => {
    const local = sample('lib', 'protocol')

    local.displaySpec = 'https://token@example.com'

    local.targets = {}

    const result = selectReviewAction([local], manifest, () => undefined)

    expect(picker.items[1]?.detail).not.toContain('token')

    picker.onDidHide.mock.calls[0]?.[0]()

    await expect(result).resolves.toBeUndefined()

    expect(host.writeText).not.toHaveBeenCalled()
    expect(picker.dispose).toHaveBeenCalledOnce()
  })

  test('distinguishes single-package and manifest actions', async () => {
    const item = sample('lib', 'outdated')
    const list = [item, sample('ui', 'up-to-date')]
    const selected = selectReviewAction(list, manifest, () => undefined)

    picker.choose('lib')

    picker.choose('Copy Agent Brief')

    await expect(selected).resolves.toEqual({ analysis: item, type: 'copy' })

    picker = new Picker()

    host.createQuickPick.mockReturnValue(picker)

    const all = selectReviewAction(list, manifest, () => undefined)

    picker.triggerButton()

    await expect(all).resolves.toEqual({ type: 'copy' })
  })
})

describe('copy agent brief', () => {
  test('marks skipped packages locally and omits their names from the clipboard and notification', async () => {
    const item = { ...sample('@internal/lib', 'protocol'), privatePackage: true, targets: {} }
    const review = selectReviewAction([item], manifest, () => undefined)

    expect(picker.items[1]?.description).toContain('Private · lookups skipped')
    picker.onDidHide.mock.calls[0]?.[0]()
    await review
    await copyAgentBrief([item], manifest)

    expect(host.writeText.mock.calls[0]?.[0]).not.toContain('@internal')
    expect(host.setStatusBarMessage.mock.calls[0]?.[0]).not.toContain('@internal')
  })

  test('writes only the formatted brief and confirms success', async () => {
    const items = [sample('lib', 'outdated'), sample('ui', 'up-to-date')]

    await expect(copyAgentBrief(items, manifest)).resolves.toBe(true)

    expect(host.writeText).toHaveBeenCalledWith(formatAgentBrief(items, manifest))
    expect(host.setStatusBarMessage).toHaveBeenCalledWith(expect.stringContaining(manifest), 4000)
  })

  test('reports clipboard failures without a success message', async () => {
    host.writeText.mockRejectedValueOnce(new Error('Unavailable'))

    await expect(copyAgentBrief([sample('lib', 'outdated')], manifest)).resolves.toBe(false)

    expect(host.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('clipboard'))
    expect(host.setStatusBarMessage).not.toHaveBeenCalled()
  })
})

describe('dependency updates', () => {
  test('checks catalog ownership even when a reopened document has the same range, spec and version', () => {
    const text = 'catalogs:\n  prod:\n    lib: "^1.0.0"\n'
    const fileName = '/workspace/pnpm-workspace.yaml'
    const document = { fileName, getText: () => text, isClosed: false, uri: Uri.parse(`file://${fileName}`), version: 1 }
    const [dependency] = parseManifest(fileName, text).dependencies

    if (!dependency) throw new Error('Expected a catalog dependency.')

    const target = dependencyTarget(document, dependency)

    expect(isCurrentTarget(document, target)).toBe(true)
    expect(isCurrentTarget({ ...document, version: 2 }, target)).toBe(false)
    expect(isCurrentTarget({ ...document, isClosed: true }, target)).toBe(false)
    expect(isCurrentTarget({ ...document, getText: () => text.replace('lib', 'api') }, target)).toBe(false)
    expect(isCurrentTarget({ ...document, getText: () => text.replace('prod', 'test') }, target)).toBe(false)
    expect(isCurrentTarget({ ...document, getText: () => text.replace('^1', '^2') }, target)).toBe(false)
  })
})
