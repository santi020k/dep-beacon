import { type DependencyAnalysis, formatAgentBrief, parseManifest } from '@santi020k/dep-beacon-core'

import { beforeEach, describe, expect, test, vi } from 'vitest'

import { PlanDocuments, planUpdatesWithAI, supportsPlanning } from '../src/ai-plan.js'

interface Uri {
  path: string
  scheme: string
}

interface Provider {
  provideTextDocumentContent(uri: Uri): string | undefined
}

const host = vi.hoisted(() => ({
  apiAvailable: true,
  close: vi.fn<(listener: (document: { uri: Uri }) => void) => void>(),
  countTokens: vi.fn(),
  disposeCancellation: vi.fn(),
  isCurrent: vi.fn<() => boolean>(),
  openTextDocument: vi.fn<(uri: Uri) => Promise<Uri>>(),
  register: vi.fn<(scheme: string, provider: Provider) => void>(),
  selectChatModels: vi.fn(),
  sendRequest: vi.fn(),
  setStatusBarMessage: vi.fn(),
  showInformationMessage: vi.fn(),
  showQuickPick: vi.fn(),
  showTextDocument: vi.fn(),
  showWarningMessage: vi.fn(),
  token: { isCancellationRequested: false, onCancellationRequested: vi.fn<(listener: () => void) => object>() },
  writeText: vi.fn()
}))

vi.mock('vscode', () => ({
  CancellationError: class extends Error {},
  env: { clipboard: { writeText: host.writeText } },
  LanguageModelChatMessage: { User: (text: string) => ({ role: 1, text }) },
  get lm() {
    return host.apiAvailable ? { selectChatModels: host.selectChatModels } : undefined
  },
  ProgressLocation: { Notification: 1 },
  Uri: { from: ({ path, scheme }: Uri) => ({ path, scheme, toString: () => scheme + path }) },
  ViewColumn: { Beside: -2 },
  window: {
    ...host,
    withProgress: (_options: object, callback: (progress: object, token: object) => Promise<string>) => (
      callback({}, host.token)
    )
  },
  workspace: {
    onDidCloseTextDocument: host.close,
    openTextDocument: host.openTextDocument,
    registerTextDocumentContentProvider: host.register
  }
}))

const manifestName = 'package.json'

const analysis = (): DependencyAnalysis => {
  const [dependency] = parseManifest(manifestName, '{"dependencies":{"lib":"^1.0.0"}}').dependencies

  if (!dependency) throw new Error('Expected a dependency.')

  return {
    dependency,
    displaySpec: dependency.spec,
    exists: true,
    isLatestSatisfied: false,
    message: 'PRIVATE_RAW_ERROR',
    packageUrl: 'https://token@example.com',
    status: 'outdated',
    targets: { current: '1.0.1', latest: '2.0.0', nextMajor: '2.0.0' }
  }
}

const analyses = [analysis()]
const plan = (selectedPackage?: string) => planUpdatesWithAI({
  analyses, documents: new PlanDocuments([]), isCurrent: host.isCurrent, manifestName, selectedPackage
})

const documentAt = (index: number) => {
  const uri = host.openTextDocument.mock.calls[index]?.[0]
  const provider = host.register.mock.calls[0]?.[1]

  if (!uri || !provider) throw new Error('Expected a virtual document.')

  return { text: () => provider.provideTextDocumentContent(uri), uri }
}

beforeEach(() => {
  vi.resetAllMocks()

  host.apiAvailable = true
  host.token.isCancellationRequested = false
  host.token.onCancellationRequested.mockReturnValue({ dispose: host.disposeCancellation })

  host.isCurrent.mockReturnValue(true)

  host.openTextDocument.mockImplementation(uri => Promise.resolve(uri))

  host.selectChatModels.mockResolvedValue([{
    countTokens: host.countTokens,
    id: 'local',
    maxInputTokens: 5000,
    name: 'Fixture',
    sendRequest: host.sendRequest,
    vendor: 'demo'
  }])

  host.showQuickPick.mockImplementation((items: unknown[]) => items[0])

  host.showInformationMessage.mockResolvedValue('Send Request')

  host.countTokens.mockResolvedValue(100)

  host.sendRequest.mockResolvedValue({ text: ['Review the ', 'major update.'] })
})

describe('native AI planning', () => {
  test('asks for a lockfile-only update to the compatible registry match and leaves checks pending', async () => {
    const item = analysis()

    item.dependency.packageName = 'picocolors'
    item.isLatestSatisfied = true
    item.lockedVersion = '1.0.0'
    item.status = 'up-to-date'
    item.targets = { current: '1.1.1', latest: '1.1.1' }

    host.showInformationMessage.mockResolvedValueOnce('Preview Request')

    await planUpdatesWithAI({
      analyses: [item], documents: new PlanDocuments([]), isCurrent: host.isCurrent, manifestName
    })

    const prompt = documentAt(0).text()

    expect(prompt).toContain('picocolors (dependencies)')
    expect(prompt).toContain('declared ^1.0.0 · locked 1.0.0 · resolves 1.1.1')
    expect(prompt).toContain('update only the lockfile to the version marked “resolves”')
    expect(prompt).toContain('Compatibility is unverified.')
    expect(prompt).toContain('Skip edits that repeat the declared range')
    expect(prompt).toContain('checks and tests as pending, without check marks')
    expect(prompt).toContain('Do not wrap the answer in a code block')
    expect(host.sendRequest).toHaveBeenCalledWith([{ role: 1, text: prompt }], {}, host.token)
  })

  test('omits a private selection from the confirmation, request and plan title', async () => {
    const item = { ...analysis(), privatePackage: true }

    item.dependency.packageName = '@internal/secret'

    await planUpdatesWithAI({
      analyses: [item],
      documents: new PlanDocuments([]),
      isCurrent: host.isCurrent,
      manifestName,
      selectedPackage: item.dependency.packageName
    })

    expect(JSON.stringify(host.showInformationMessage.mock.calls)).not.toContain('@internal')
    expect(JSON.stringify(host.sendRequest.mock.calls)).not.toContain('@internal')
    expect(documentAt(0).text()).not.toContain('@internal')
  })

  test('previews exactly the request sent and opens a read-only plan without clipboard or file writes', async () => {
    expect(supportsPlanning()).toBe(true)
    expect(host.selectChatModels).not.toHaveBeenCalled()

    host.showInformationMessage.mockResolvedValueOnce('Preview Request').mockImplementationOnce(() => {
      expect(host.countTokens).not.toHaveBeenCalled()
      expect(host.sendRequest).not.toHaveBeenCalled()

      return 'Send Request'
    })

    await plan('lib')

    const request = documentAt(0)
    const result = documentAt(1)

    expect(request.uri.scheme).toBe('dep-beacon')
    expect(request.text()).toContain(formatAgentBrief(analyses, manifestName))
    expect(request.text()).not.toMatch(/PRIVATE_RAW_ERROR|token@example/u)
    expect(host.showInformationMessage.mock.calls[0]?.[0]).toContain('Fixture (demo)')
    expect(host.showInformationMessage.mock.calls[0]?.[0]).toContain('lib in package.json')
    expect(host.sendRequest).toHaveBeenCalledWith([{ role: 1, text: request.text() }], {}, host.token)
    expect(result.uri.path).toMatch(/Update plan\.md$/u)
    expect(result.text()).toContain('Generated by Fixture')
    expect(result.text()).toContain('Review the major update.')
    expect(host.disposeCancellation).toHaveBeenCalledOnce()
    expect(host.writeText).not.toHaveBeenCalled()

    host.close.mock.calls[0]?.[0]({ uri: request.uri })

    expect(request.text()).toBeUndefined()
    expect(result.text()).toContain('major update')
  })

  test('older hosts can explicitly copy the same brief without selecting a model', async () => {
    host.apiAvailable = false

    host.showWarningMessage.mockResolvedValueOnce('Copy Agent Brief')

    expect(supportsPlanning()).toBe(false)

    await plan()

    expect(host.selectChatModels).not.toHaveBeenCalled()
    expect(host.writeText).toHaveBeenCalledWith(formatAgentBrief(analyses, manifestName))
  })

  test.each([
    ['no models', () => host.selectChatModels.mockResolvedValue([])],
    ['denied permission', () => host.selectChatModels.mockRejectedValue(Object.assign(new Error('private'), {
      code: 'NoPermissions'
    }))],
    ['provider failure', () => host.sendRequest.mockRejectedValue(new Error('private'))],
    ['empty reply', () => host.sendRequest.mockResolvedValue({ text: [' '] })]
  ])('offers a local fallback on %s without exposing errors or copying automatically', async (_reason, prepare) => {
    prepare()

    await plan()

    expect(host.showWarningMessage).toHaveBeenCalledWith(expect.not.stringContaining('private'), 'Copy Agent Brief')
    expect(host.writeText).not.toHaveBeenCalled()
    expect(host.showTextDocument).not.toHaveBeenCalled()
  })

  test('offers a local fallback if the brief exceeds the selected model’s context', async () => {
    host.countTokens.mockResolvedValue(6000)

    await plan()

    expect(host.sendRequest).not.toHaveBeenCalled()
    expect(host.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('input limit'), 'Copy Agent Brief')
  })

  test.each([
    ['picker closed', () => host.showQuickPick.mockResolvedValue(undefined)],
    ['send declined', () => host.showInformationMessage.mockResolvedValue(undefined)],
    ['preview cancelled', () => host.showInformationMessage.mockResolvedValueOnce('Preview Request').mockResolvedValueOnce('Cancel')],
    ['progress cancelled', () => {
      host.token.isCancellationRequested = true
    }]
  ])('does not disclose data on %s', async (_reason, prepare) => {
    prepare()

    await plan()

    expect(host.countTokens).not.toHaveBeenCalled()
    expect(host.sendRequest).not.toHaveBeenCalled()
    expect(host.writeText).not.toHaveBeenCalled()
    expect(host.showWarningMessage).not.toHaveBeenCalled()
  })

  test('rechecks the analysis before sharing data and before sending', async () => {
    host.isCurrent.mockReturnValueOnce(true).mockReturnValue(false)

    await plan()

    expect(host.sendRequest).not.toHaveBeenCalled()
    expect(host.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('changed'))
  })

  test('does not present a stale result', async () => {
    host.sendRequest.mockImplementation(() => {
      host.isCurrent.mockReturnValue(false)

      return { text: ['Stale response'] }
    })

    await plan()

    expect(host.showTextDocument).not.toHaveBeenCalled()
    expect(host.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('changed'))
  })

  test('discards a cancelled response while reading the stream', async () => {
    host.sendRequest.mockImplementation(() => {
      host.token.isCancellationRequested = true

      return { text: ['Partial response'] }
    })

    await plan()

    expect(host.showTextDocument).not.toHaveBeenCalled()
    expect(host.showWarningMessage).not.toHaveBeenCalled()
  })

  test('cancels a stalled stream without waiting for another part or opening a partial plan', async () => {
    const next = vi.fn().mockResolvedValueOnce({ done: false, value: 'Partial' })
      .mockReturnValueOnce(new Promise<never>(() => {}))

    host.sendRequest.mockResolvedValue({ text: { [Symbol.asyncIterator]: () => ({ next }) } })

    const pending = plan()

    await vi.waitFor(() => {
      expect(next).toHaveBeenCalledTimes(2)
    })

    host.token.isCancellationRequested = true
    host.token.onCancellationRequested.mock.calls[0]?.[0]()

    await pending

    expect(host.disposeCancellation).toHaveBeenCalledOnce()
    expect(host.showTextDocument).not.toHaveBeenCalled()
    expect(host.showWarningMessage).not.toHaveBeenCalled()
  })
})
