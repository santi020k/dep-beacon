import { isSupportedManifestPath } from '@santi020k/dep-beacon-core'

import * as vscode from 'vscode'

type GetBrief = (document: vscode.TextDocument) => Promise<string | undefined>

interface Invocation {
  input?: object
}

interface ReviewTool {
  invoke: (options: Invocation, token: vscode.CancellationToken) => Promise<{ content: unknown[] }>
  prepareInvocation: (options: Invocation, token: vscode.CancellationToken) => {
    confirmationMessages: { message: string, title: string }
    invocationMessage: string
  }
}

// The minimum supported VS Code version predates the language model tool API.
interface ChatHost {
  LanguageModelTextPart?: new (value: string) => { value: string }
  LanguageModelToolResult?: new (content: unknown[]) => { content: unknown[] }
  lm?: { registerTool?: (name: string, tool: ReviewTool) => vscode.Disposable }
  workspace: typeof vscode.workspace
}

const host: ChatHost = vscode

const canShare = (): boolean => {
  const config = host.workspace.getConfiguration('depBeacon')

  return host.workspace.isTrusted &&
    config.get<unknown>('enable', true) === true &&
    config.get<unknown>('enableChatTool', false) === true
}

const activeManifest = (): vscode.TextDocument => {
  if (!canShare()) {
    throw new Error('The Dep Beacon chat tool requires a trusted workspace and explicit opt-in in Settings.')
  }

  const document = vscode.window.activeTextEditor?.document

  if (!document || document.isClosed || document.uri.scheme !== 'file' || document.uri.authority ||
    !isSupportedManifestPath(document.fileName) || !host.workspace.getWorkspaceFolder(document.uri)) {
    throw new Error('Open a local package.json, pnpm-workspace.yaml, or pnpm-workspace.yml in this workspace.')
  }

  return document
}

const invocationDocument = ({ input }: Invocation, token: vscode.CancellationToken): vscode.TextDocument => {
  if (token.isCancellationRequested) throw new vscode.CancellationError()

  if (input && Object.keys(input).length) throw new Error('Dep Beacon accepts no arguments. It uses the active manifest.')

  return activeManifest()
}

const readBrief = async (
  document: vscode.TextDocument,
  token: vscode.CancellationToken,
  getBrief: GetBrief
): Promise<string | undefined> => {
  let listener: vscode.Disposable | undefined

  try {
    const cancelled = new Promise<undefined>(resolve => {
      listener = token.onCancellationRequested(() => {
        resolve(undefined)
      })
    })

    return await Promise.race([getBrief(document), cancelled])
  } catch {
    // Errors from registry lookups or local files may contain private details.
    return undefined
  } finally {
    listener?.dispose()
  }
}

export const registerChatTool = (getBrief: GetBrief): vscode.Disposable | undefined => {
  const { LanguageModelTextPart, LanguageModelToolResult, lm } = host

  if (!lm?.registerTool || !LanguageModelTextPart || !LanguageModelToolResult) return undefined

  return lm.registerTool('depBeacon_reviewDependencies', {
    async invoke(options, token) {
      const document = invocationDocument(options, token)
      const { version } = document
      const brief = await readBrief(document, token, getBrief)

      if (token.isCancellationRequested) throw new vscode.CancellationError()

      if (activeManifest() !== document || document.version !== version) {
        throw new Error('The active manifest changed. Review it again before sharing a brief.')
      }

      if (!brief) throw new Error('No dependency brief is available. Check the active manifest in Dep Beacon.')

      return new LanguageModelToolResult([new LanguageModelTextPart(brief)])
    },
    prepareInvocation(options, token) {
      invocationDocument(options, token)

      // Preparation can be abandoned and has no shared call ID. Refer to the file at run time.
      return {
        confirmationMessages: {
          message: 'When this tool runs, it shares a brief for the active manifest with VS Code Chat and its model provider. It may include package and catalog names, locked versions, and advisory IDs. Packages marked private are redacted. Your registry and OSV settings apply. This tool makes no edits.',
          title: 'Share a dependency brief with VS Code Chat?'
        },
        invocationMessage: 'Reviewing dependencies in the active manifest'
      }
    }
  })
}
