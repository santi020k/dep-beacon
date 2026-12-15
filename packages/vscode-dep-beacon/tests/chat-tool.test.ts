import { beforeEach, describe, expect, test, vi } from 'vitest'

import { registerChatTool } from '../src/chat-tool.js'

class Token {
  isCancellationRequested = false
  dispose = vi.fn()
  onCancellationRequested = vi.fn<(callback: () => void) => { dispose: () => void }>(() => ({ dispose: this.dispose }))

  cancel(): void {
    this.isCancellationRequested = true

    this.onCancellationRequested.mock.calls[0]?.[0]()
  }
}

interface RegisteredTool {
  invoke: (options: { input?: object }, token: Token) => Promise<unknown>
  prepareInvocation: (options: { input?: object }, token: Token) => {
    confirmationMessages: { title: string, message: string }
  }
}

const host = vi.hoisted(() => ({
  apiAvailable: true,
  dispose: vi.fn(),
  document: { fileName: 'package.json', isClosed: false, uri: { authority: '', scheme: 'file' }, version: 1 },
  inWorkspace: true,
  registerTool: vi.fn<(name: string, tool: RegisteredTool) => { dispose: () => void }>(),
  settings: new Map<string, boolean>(),
  trusted: true
}))

vi.mock('vscode', () => ({
  CancellationError: class extends Error {
    constructor() {
      super('Cancelled')
    }
  },
  LanguageModelTextPart: class {
    constructor(readonly value: string) {}
  },
  LanguageModelToolResult: class {
    constructor(readonly content: unknown[]) {}
  },
  get lm() {
    return host.apiAvailable ? { registerTool: host.registerTool } : undefined
  },
  window: {
    get activeTextEditor() {
      return { document: host.document }
    }
  },
  workspace: {
    getConfiguration: () => ({ get: (key: string, fallback: boolean) => host.settings.get(key) ?? fallback }),
    getWorkspaceFolder: () => host.inWorkspace ? {} : undefined,
    get isTrusted() {
      return host.trusted
    }
  }
}))

const getBrief = vi.fn<() => Promise<string | undefined>>()

const registeredTool = (): RegisteredTool => {
  registerChatTool(getBrief)

  const tool = host.registerTool.mock.calls[0]?.[1]

  if (!tool) throw new Error('Missing chat tool registration.')

  return tool
}

beforeEach(() => {
  vi.resetAllMocks()

  host.apiAvailable = true
  host.inWorkspace = true
  host.trusted = true
  host.document = { fileName: 'package.json', isClosed: false, uri: { authority: '', scheme: 'file' }, version: 1 }
  host.settings = new Map([['enableChatTool', true]])

  host.registerTool.mockReturnValue({ dispose: host.dispose })

  getBrief.mockResolvedValue('Limited dependency brief')
})

describe('VS Code chat tool', () => {
  test('skips older hosts and returns the native registration on supported hosts', () => {
    host.apiAvailable = false

    expect(registerChatTool(getBrief)).toBeUndefined()
    expect(host.registerTool).not.toHaveBeenCalled()

    host.apiAvailable = true

    registerChatTool(getBrief)?.dispose()

    expect(host.registerTool.mock.calls[0]?.[0]).toBe('depBeacon_reviewDependencies')
    expect(host.dispose).toHaveBeenCalledOnce()
  })

  test('requests confirmation without analysis, then returns only the brief', async () => {
    const tool = registeredTool()
    const token = new Token()

    host.document.fileName = '/private/project/pnpm-workspace.yml'

    const { confirmationMessages } = tool.prepareInvocation({ input: {} }, token)

    expect(confirmationMessages.title).toContain('Share')
    expect(confirmationMessages.message).toContain('Packages marked private are redacted')
    expect(confirmationMessages.message).toContain('model provider')
    expect(confirmationMessages.message).not.toContain('/private/')
    expect(getBrief).not.toHaveBeenCalled()

    await expect(tool.invoke({ input: {} }, token)).resolves.toEqual({ content: [{ value: 'Limited dependency brief' }] })

    expect(getBrief).toHaveBeenCalledWith(host.document)
    expect(token.dispose).toHaveBeenCalledOnce()
  })

  test.each([
    ['missing opt-in', () => {
      host.settings.clear()
    }],
    ['disabled extension', () => {
      host.settings.set('enable', false)
    }],
    ['untrusted workspace', () => {
      host.trusted = false
    }],
    ['file outside workspace', () => {
      host.inWorkspace = false
    }],
    ['remote URI', () => {
      host.document.uri.scheme = 'vscode-remote'
    }],
    ['network share', () => {
      host.document.uri.authority = 'server'
    }],
    ['closed document', () => {
      host.document.isClosed = true
    }],
    ['unsupported file', () => {
      host.document.fileName = 'secret.txt'
    }]
  ] as const)('refuses to read a manifest with %s', async (_name, disable) => {
    const tool = registeredTool()

    disable()

    expect(() => tool.prepareInvocation({}, new Token())).toThrow()

    await expect(tool.invoke({}, new Token())).rejects.toThrow()

    expect(getBrief).not.toHaveBeenCalled()
  })

  test('rejects model-supplied paths', async () => {
    await expect(registeredTool().invoke({ input: { file: 'private/package.json' } }, new Token()))
      .rejects.toThrow('no arguments')

    expect(getBrief).not.toHaveBeenCalled()
  })

  test.each([
    ['editor switches', () => {
      host.document = { ...host.document }
    }],
    ['manifest changes', () => {
      host.document.version += 1
    }],
    ['trust changes', () => {
      host.trusted = false
    }],
    ['opt-in revoked', () => {
      host.settings.set('enableChatTool', false)
    }]
  ] as const)('discards the result if %s during analysis', async (_name, change) => {
    const invocation = registeredTool().invoke({}, new Token())

    change()

    await expect(invocation).rejects.toThrow()
  })

  test('honors early and in-flight cancellation without waiting for the analysis', async () => {
    const tool = registeredTool()
    const before = new Token()

    before.cancel()

    await expect(tool.invoke({}, before)).rejects.toThrow('Cancelled')

    expect(getBrief).not.toHaveBeenCalled()

    getBrief.mockReturnValueOnce(new Promise(() => undefined))

    const during = new Token()
    const invocation = tool.invoke({}, during)

    during.cancel()

    await expect(invocation).rejects.toThrow('Cancelled')

    expect(during.dispose).toHaveBeenCalledOnce()
  })

  test('omits raw analysis errors and handles empty briefs', async () => {
    const tool = registeredTool()

    getBrief.mockRejectedValueOnce(new Error('/private/registry-credentials')).mockResolvedValueOnce(undefined)

    await expect(tool.invoke({}, new Token())).rejects.toThrow('No dependency brief')
    await expect(tool.invoke({}, new Token())).rejects.toThrow('No dependency brief')
  })
})
