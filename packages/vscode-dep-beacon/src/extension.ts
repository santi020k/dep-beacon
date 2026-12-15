import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import {
  analyzeDependencies,
  type CatalogSnapshot,
  collectCatalogSnapshot,
  type DependencyAnalysis,
  formatAgentBrief,
  formatDependencyHint,
  formatDependencyHover,
  formatUpdatePlan,
  isHighRiskSeverity,
  type ManifestParseResult,
  NpmRegistryClient,
  OsvClient,
  parseManifest,
  projectContext,
  sortPackageJsonDependencies,
  type TextRange
} from '@santi020k/dep-beacon-core'

import * as vscode from 'vscode'

import { PlanDocuments, planUpdatesWithAI, supportsPlanning } from './ai-plan.js'
import { registerChatTool } from './chat-tool.js'
import { type DepBeaconConfig, getDepBeaconConfig, type PackageManagerPreference } from './config.js'
import {
  bulkUpdateSpec,
  type BulkUpdateStrategy,
  type DecorationTone,
  type ResolvedUpdateAction,
  resolvedUpdateActions,
  reviewSignal
} from './presentation.js'
import {
  isSupportedDocument, type LookupPolicy, nearestCatalog, ReviewHistory, visibleManifests, workspaceRoot
} from './project.js'
import {
  copyAgentBrief, dependencyTarget, type DependencyUpdateTarget, isCurrentTarget, type ReviewAction, selectReviewAction
} from './review.js'

type ReviewMode = 'copy' | 'plan' | 'review' | 'summary' | 'verify'

interface CachedAnalysis {
  analyses: DependencyAnalysis[]
  catalogEditTargets: CatalogEditTarget[]
  catalogSnapshot: CatalogSnapshot
  lookupPolicy: LookupPolicy
  expiresAt: number
  fingerprint: string
  parseResult: ManifestParseResult
}

interface InflightAnalysis {
  fingerprint: string
  id: symbol
  request: Promise<DependencyAnalysis[]>
}

interface ProcessWarning extends Error {
  code?: string
}

interface UpdateDependencyArgs extends DependencyUpdateTarget {
  targetSpec: string
}

interface PickDependencyUpdateArgs extends DependencyUpdateTarget {
  actions: ResolvedUpdateAction[]
  packageName: string
}

interface CatalogEditTarget extends DependencyUpdateTarget {
  catalogName?: string
  packageName: string
}

interface CatalogWorkspaceData {
  editTargets: CatalogEditTarget[]
  snapshot: CatalogSnapshot
}

interface BulkUpdateEdit {
  count: number
  edit: vscode.WorkspaceEdit
}

const DOCUMENT_SELECTOR: vscode.DocumentSelector = [
  { language: 'json', scheme: 'file' },
  { language: 'jsonc', scheme: 'file' },
  { language: 'yaml', scheme: 'file' }
]

const STALE_REVIEW_MESSAGE = 'Dependency signals changed. Review the manifest again.'
const LOCAL_LOG_FILE_NAME = 'dep-beacon-extension-host.log'
const LOCAL_DIAGNOSTIC_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const satisfies readonly NodeJS.Signals[]
let localRuntimeDiagnosticsRegistered = false

const toVscodeRange = (range: TextRange): vscode.Range => new vscode.Range(
  range.startPosition.line, range.startPosition.character, range.endPosition.line, range.endPosition.character
)

const toCodeLensRange = (range: TextRange): vscode.Range => new vscode.Range(
  range.startPosition.line, range.startPosition.character, range.startPosition.line, range.startPosition.character
)

const isWorkspaceManifestDocument = (document: vscode.TextDocument): boolean => {
  const name = basename(document.fileName)

  return name === 'pnpm-workspace.yaml' || name === 'pnpm-workspace.yml'
}

const isLocalExtensionHost = (): boolean => process.env.DEP_BEACON_EXTENSION_ENV === 'local'

const configuredLogFilePath = (): string | undefined => {
  const filePath = process.env.DEP_BEACON_LOG_FILE?.trim()

  return filePath || undefined
}

const shouldRegisterLocalRuntimeDiagnostics = (): boolean => (
  isLocalExtensionHost() || configuredLogFilePath() !== undefined
)

const localLogFilePath = (context: vscode.ExtensionContext): string | undefined => (
  configuredLogFilePath() ?? (isLocalExtensionHost() ? join(context.logUri.fsPath, LOCAL_LOG_FILE_NAME) : undefined)
)

const isDepBeaconWarning = (warning: ProcessWarning, context: vscode.ExtensionContext): boolean => {
  const stack = warning.stack ?? ''
  const extensionPath = context.extensionUri.fsPath

  return stack.includes(extensionPath) || stack.includes('/vscode-dep-beacon/') || stack.includes('\\vscode-dep-beacon\\')
}

const reviewDocument = (uri?: vscode.Uri): vscode.TextDocument | undefined => uri ?
  vscode.window.visibleTextEditors.find(editor => editor.document.uri.toString() === uri.toString())?.document :
  vscode.window.activeTextEditor?.document

const describeDocument = (document: vscode.TextDocument): string => vscode.workspace.asRelativePath(document.uri, false)

const formatReplacement = (currentText: string, targetSpec: string): string => {
  const trimmed = currentText.trimStart()

  if (trimmed.startsWith('\'')) return `'${targetSpec}'`

  if (trimmed.startsWith('"')) return `"${targetSpec}"`

  return targetSpec
}

const createDecoration = (color: vscode.ThemeColor): vscode.TextEditorDecorationType => (
  vscode.window.createTextEditorDecorationType({
    after: {
      color,
      margin: '0 0 0 1rem'
    },
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  })
)

const updateLensTitle = (analysis: DependencyAnalysis, actions: readonly ResolvedUpdateAction[]): string => {
  const [action] = actions

  if (!action || actions.length !== 1) return '$(arrow-up) Choose version…'

  const verb = analysis.isLatestSatisfied && action.kind === 'latest' ? 'Sync range' : 'Update to'

  return `$(arrow-up) ${verb} ${action.targetSpec}`
}

const catalogReferenceName = (spec: string): string | undefined => {
  if (spec === 'catalog:') return undefined

  return /^catalog:(?<catalogName>[a-z0-9_-]+)$/iu.exec(spec)?.groups?.catalogName
}

const isCatalogReference = (analysis: DependencyAnalysis): boolean => analysis.dependency.source === 'package-json' && analysis.dependency.spec.startsWith('catalog:')
const catalogNamesEqual = (left: string | undefined, right: string | undefined): boolean => (left ?? '') === (right ?? '')

const catalogEditTargets = (document: vscode.TextDocument, manifest: ManifestParseResult): CatalogEditTarget[] => (
  manifest.dependencies.flatMap(dependency => {
    if (dependency.section !== 'catalog' && dependency.section !== 'catalogs') return []

    return [{
      ...dependencyTarget(document, dependency),
      catalogName: dependency.catalogName,
      packageName: dependency.packageName
    }]
  })
)

const diagnosticSeverity = (analysis: DependencyAnalysis): vscode.DiagnosticSeverity | undefined => {
  switch (analysis.status) {
    case 'invalid':
      return vscode.DiagnosticSeverity.Error

    case 'missing':
      return vscode.DiagnosticSeverity.Error

    case 'vulnerable':
      return isHighRiskSeverity(analysis.vulnerability?.severity) ?
        vscode.DiagnosticSeverity.Error :
        vscode.DiagnosticSeverity.Warning

    case 'outdated':
      return vscode.DiagnosticSeverity.Information

    case 'unavailable':
      return vscode.DiagnosticSeverity.Warning

    case 'protocol':
      return undefined

    case 'up-to-date':
      return undefined
  }
}

const createFingerprint = (document: vscode.TextDocument, config: DepBeaconConfig): string => JSON.stringify([
  workspaceRoot(document),
  document.version,
  config.enable,
  config.includePrerelease,
  config.checkVulnerabilities,
  config.registryUrl,
  config.privatePackages,
  config.skipLookups
])

const errorMessage = (error: unknown): string => error instanceof Error ? error.stack ?? error.message : String(error)

const fileExists = async (uri: vscode.Uri): Promise<boolean> => {
  try {
    await vscode.workspace.fs.stat(uri)

    return true
  } catch {
    return false
  }
}

const resolvePackageManager = async (folder: vscode.Uri, preference: PackageManagerPreference): Promise<'npm' | 'pnpm' | 'yarn'> => {
  if (preference !== 'auto') return preference

  if (await fileExists(vscode.Uri.joinPath(folder, 'pnpm-lock.yaml'))) return 'pnpm'

  if (await fileExists(vscode.Uri.joinPath(folder, 'yarn.lock'))) return 'yarn'

  return 'npm'
}

export class DepBeaconController implements vscode.CodeActionProvider, vscode.CodeLensProvider, vscode.HoverProvider {
  readonly #cache = new Map<string, CachedAnalysis>()
  readonly #decorationTypes: Record<DecorationTone, vscode.TextEditorDecorationType>
  readonly #diagnostics: vscode.DiagnosticCollection
  readonly #catalogDiscoveryUris = new Set<string>()
  readonly #history = new ReviewHistory()
  readonly #inflightAnalyses = new Map<string, InflightAnalysis>()
  readonly #logFilePath: string | undefined
  readonly #onDidChangeCodeLenses = new vscode.EventEmitter<void>()
  readonly #output: vscode.OutputChannel
  readonly #plans: PlanDocuments
  readonly #subscriptions: vscode.Disposable[] = []
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  #fileLoggingDisabled = false
  #osvClient: OsvClient | undefined
  #registryClient: NpmRegistryClient | undefined
  #registryClientKey: string | undefined

  readonly onDidChangeCodeLenses = this.#onDidChangeCodeLenses.event

  constructor(context: vscode.ExtensionContext) {
    this.#diagnostics = vscode.languages.createDiagnosticCollection('dep-beacon')

    this.#output = vscode.window.createOutputChannel('Dep Beacon', { log: true })

    this.#plans = new PlanDocuments(context.subscriptions)

    this.#logFilePath = localLogFilePath(context)

    this.initializeFileLog()

    this.registerLocalRuntimeDiagnostics(context)

    this.log('Activating Dep Beacon.')

    this.log(`Runtime: pid ${process.pid}, node ${process.version}, VS Code ${vscode.version}, platform ${process.platform}/${process.arch}.`)

    if (this.#logFilePath) this.log(`Mirroring Dep Beacon diagnostics to ${this.#logFilePath}.`)

    this.#decorationTypes = {
      green: createDecoration(new vscode.ThemeColor('charts.green')),
      muted: createDecoration(new vscode.ThemeColor('descriptionForeground')),
      orange: createDecoration(new vscode.ThemeColor('charts.orange')),
      red: createDecoration(new vscode.ThemeColor('charts.red')),
      yellow: createDecoration(new vscode.ThemeColor('charts.yellow'))
    }

    context.subscriptions.push(
      this.#diagnostics, this.#output, this.#onDidChangeCodeLenses, ...Object.values(this.#decorationTypes)
    )

    this.#subscriptions.push(
      vscode.languages.registerCodeActionsProvider(DOCUMENT_SELECTOR, this, {
        providedCodeActionKinds: [vscode.CodeActionKind.QuickFix]
      }),
      vscode.languages.registerCodeLensProvider(DOCUMENT_SELECTOR, this),
      vscode.languages.registerHoverProvider(DOCUMENT_SELECTOR, this),
      vscode.workspace.onDidChangeTextDocument(event => {
        if (isWorkspaceManifestDocument(event.document)) {
          this.clearCatalogData()

          this.refreshVisibleEditors(false, 'pnpm catalog changed')
        }

        this.schedule(event.document, false, 'document changed')
      }),
      vscode.workspace.onDidOpenTextDocument(document => {
        if (this.#catalogDiscoveryUris.has(document.uri.toString())) return

        if (isWorkspaceManifestDocument(document)) {
          this.clearCatalogData()

          this.refreshVisibleEditors(false, 'pnpm catalog opened')
        }

        this.schedule(document, false, 'document opened')
      }),
      vscode.workspace.onDidSaveTextDocument(document => {
        if (isWorkspaceManifestDocument(document)) {
          this.clearCatalogData()

          this.refreshVisibleEditors(false, 'pnpm catalog saved')
        }

        this.schedule(document, true, 'document saved')

        this.runInstallOnSave(document).catch((error: unknown) => {
          this.logError(error, `Install-on-save failed for ${describeDocument(document)}.`)
        })
      }),
      vscode.workspace.onDidCloseTextDocument(document => {
        const key = document.uri.toString()

        clearTimeout(this.#timers.get(key))

        this.#timers.delete(key)

        this.#cache.delete(key)

        this.#inflightAnalyses.delete(key)

        this.#diagnostics.delete(document.uri)
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.resetProject()
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.resetProject()
      }),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (!event.affectsConfiguration('depBeacon')) return

        this.resetProject()
      }),
      vscode.window.onDidChangeVisibleTextEditors(editors => {
        for (const document of visibleManifests(editors, this.#cache, this.#timers, this.#inflightAnalyses)) {
          this.schedule(document, false, 'manifest became visible')
        }

        this.updateVisibleDecorations()
      }),
      vscode.commands.registerCommand('depBeacon.reviewDependencies', (uri?: vscode.Uri) => this.review('review', uri)),
      vscode.commands.registerCommand('depBeacon.planUpdates', (uri?: vscode.Uri) => this.review('summary', uri)),
      vscode.commands.registerCommand('depBeacon.verifyUpdates', (uri?: vscode.Uri) => this.review('verify', uri)),
      vscode.commands.registerCommand('depBeacon.copyAgentBrief', (uri?: vscode.Uri) => this.review('copy', uri)),
      vscode.commands.registerCommand('depBeacon.planUpdatesWithAI', (uri?: vscode.Uri) => this.review('plan', uri)),
      vscode.commands.registerCommand('depBeacon.refresh', () => {
        this.refreshVisibleEditors(true, 'manual refresh command')
      }),
      vscode.commands.registerCommand('depBeacon.clearCache', () => {
        this.clearCache()

        this.log('Registry cache cleared by command.')

        return vscode.window.showInformationMessage('Dep Beacon registry cache cleared.').then(undefined, (error: unknown) => {
          this.logError(error, 'Failed to show cache-cleared message.')
        })
      }),
      vscode.commands.registerCommand('depBeacon.togglePrerelease', () => this.togglePrerelease()),
      vscode.commands.registerCommand('depBeacon.sortManifest', () => this.sortCurrentManifest()),
      vscode.commands.registerCommand('depBeacon.runInstall', () => this.runInstall(vscode.window.activeTextEditor?.document)),
      vscode.commands.registerCommand('depBeacon.openDocs', () => this.openDocs()),
      vscode.commands.registerCommand('depBeacon.showOutput', () => {
        this.log('Debug output opened by command.')

        this.#output.show()
      }),
      vscode.commands.registerCommand('depBeacon.openPackage', (url: string) => vscode.env.openExternal(vscode.Uri.parse(url))),
      vscode.commands.registerCommand('depBeacon.pickDependencyUpdate', (args: PickDependencyUpdateArgs) => this.pickDependencyUpdate(args)),
      vscode.commands.registerCommand('depBeacon.updateDependency', (args: UpdateDependencyArgs) => this.updateDependency(args))
    )

    this.watchProjectFiles()

    const tool = registerChatTool(async document => {
      const analyses = await this.analyzeDocument(document, true)
      const cached = this.#cache.get(document.uri.toString())

      if (cached?.analyses !== analyses || cached.parseResult.errors.length ||
        !this.isCurrentReview(document, cached)) return undefined

      return formatAgentBrief(analyses, basename(document.fileName))
    })

    if (tool) this.#subscriptions.push(tool)

    this.log('Registered Dep Beacon commands and providers.')

    context.subscriptions.push(...this.#subscriptions)
  }

  watchProjectFiles(): void {
    const userConfig = resolve(process.env.npm_config_userconfig ?? process.env.NPM_CONFIG_USERCONFIG ?? join(homedir(), '.npmrc'))
    const inputs = '**/{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,pnpm-workspace.yaml,pnpm-workspace.yml,.npmrc}'

    const changed = (uri: vscode.Uri): void => {
      if (basename(uri.fsPath) === '.npmrc' || uri.fsPath === userConfig) this.resetProject()
      else {
        this.clearCatalogData()

        this.refreshVisibleEditors(false, 'project files changed')
      }
    }

    const personal = new vscode.RelativePattern(vscode.Uri.file(dirname(userConfig)), basename(userConfig))

    for (const pattern of [inputs, personal]) {
      const watcher = vscode.workspace.createFileSystemWatcher(pattern)

      this.#subscriptions.push(
        watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed)
      )
    }
  }

  resetProject(): void {
    this.clearCache()

    this.refreshVisibleEditors(false, 'workspace or registry configuration changed')
  }

  initializeFileLog(): void {
    if (!this.#logFilePath) return

    try {
      mkdirSync(dirname(this.#logFilePath), { recursive: true })

      appendFileSync(this.#logFilePath, `\n--- Dep Beacon session started ${new Date().toISOString()} pid ${process.pid} ---\n`, 'utf8')
    } catch (error) {
      this.#fileLoggingDisabled = true

      this.#output.appendLine(`[${new Date().toISOString()}] File logging disabled: ${errorMessage(error)}`)
    }
  }

  appendFileLog(line: string): void {
    if (!this.#logFilePath || this.#fileLoggingDisabled) return

    try {
      appendFileSync(this.#logFilePath, `${line}\n`, 'utf8')
    } catch (error) {
      this.#fileLoggingDisabled = true

      this.#output.appendLine(`[${new Date().toISOString()}] File logging disabled: ${errorMessage(error)}`)
    }
  }

  registerLocalRuntimeDiagnostics(context: vscode.ExtensionContext): void {
    if (!shouldRegisterLocalRuntimeDiagnostics() || localRuntimeDiagnosticsRegistered) return

    const warningListener = (warning: ProcessWarning) => {
      if (!isDepBeaconWarning(warning, context)) return

      const code = warning.code ? ` [${warning.code}]` : ''

      this.log(`Node warning captured: ${warning.name}${code}: ${warning.message}`)

      for (const line of (warning.stack ?? '').split(/\r?\n/u).slice(1)) {
        this.log(`  ${line}`)
      }
    }

    const unhandledRejectionListener = (reason: unknown) => {
      this.logError(reason, 'Unhandled promise rejection.')
    }

    const uncaughtExceptionMonitorListener = (error: Error, origin: NodeJS.UncaughtExceptionOrigin) => {
      this.logError(error, `Uncaught exception monitor (${origin}).`)
    }

    const signalListeners: { listener: () => void, signal: typeof LOCAL_DIAGNOSTIC_SIGNALS[number] }[] = []

    for (const signal of LOCAL_DIAGNOSTIC_SIGNALS) {
      const listener = () => {
        this.log(`Received ${signal}; re-sending signal after writing diagnostics.`)

        for (const registered of signalListeners) {
          process.off(registered.signal, registered.listener)
        }

        process.kill(process.pid, signal)
      }

      process.once(signal, listener)

      signalListeners.push({ listener, signal })
    }

    process.on('warning', warningListener)

    process.on('unhandledRejection', unhandledRejectionListener)

    process.on('uncaughtExceptionMonitor', uncaughtExceptionMonitorListener)

    localRuntimeDiagnosticsRegistered = true

    context.subscriptions.push({
      dispose: () => {
        process.off('warning', warningListener)

        process.off('unhandledRejection', unhandledRejectionListener)

        process.off('uncaughtExceptionMonitor', uncaughtExceptionMonitorListener)

        for (const { listener, signal } of signalListeners) {
          process.off(signal, listener)
        }

        localRuntimeDiagnosticsRegistered = false
      }
    })
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    const config = getDepBeaconConfig(document.uri)

    if (!config.enable || !isSupportedDocument(document)) return []

    try {
      const analyses = await this.analyzeDocument(document)
      const catalogEditTargets = this.#cache.get(document.uri.toString())?.catalogEditTargets ?? []

      return analyses.flatMap(analysis => this.createCodeLenses(document, analysis, catalogEditTargets))
    } catch (error) {
      this.logError(error, `Failed to provide CodeLens for ${describeDocument(document)}.`)

      return []
    }
  }

  async review(mode: ReviewMode, uri?: vscode.Uri): Promise<void> {
    const document = reviewDocument(uri)

    if (!getDepBeaconConfig(document?.uri).enable) {
      await vscode.window.showInformationMessage('Enable Dep Beacon in Settings to review dependencies.')

      return
    }

    if (!document || !isSupportedDocument(document)) {
      await vscode.window.showInformationMessage('Open package.json, pnpm-workspace.yaml, or pnpm-workspace.yml to review dependencies.')

      return
    }

    try {
      await this.reviewManifest(document, mode)
    } catch (error) {
      this.logError(error, `Failed to review ${describeDocument(document)}.`)

      await vscode.window.showErrorMessage('Dep Beacon could not review dependencies. See the Dep Beacon output for details.')
    }
  }

  async reviewManifest(document: vscode.TextDocument, mode: ReviewMode): Promise<void> {
    const before = this.#history.get(document)

    if (mode === 'verify' && !before) {
      await this.offerInitialReview(document)

      return
    }

    const comparing = Boolean(before) && (mode === 'review' || mode === 'verify')
    const cached = await this.loadReview(document, comparing)

    if (!cached) return

    const action = await this.chooseAction(document, cached, mode, comparing)

    if (!this.isCurrentReview(document, cached) || this.#history.get(document) !== before) {
      await vscode.window.showWarningMessage(STALE_REVIEW_MESSAGE)

      return
    }

    await this.completeReview(document, cached, action)
  }

  async offerInitialReview(document: vscode.TextDocument): Promise<void> {
    const review = 'Review Dependencies'

    const choice = await vscode.window.showInformationMessage(
      'Review this manifest first to compare changes during this session.', review
    )

    if (choice === review && !document.isClosed) await this.review('review', document.uri)
  }

  chooseAction(
    document: vscode.TextDocument, cached: CachedAnalysis, mode: ReviewMode, comparing: boolean
  ): Promise<ReviewAction | undefined> | ReviewAction {
    if (mode !== 'review') return { type: mode }

    if (!cached.analyses.length) return { type: 'verify' }

    const getTarget = (analysis: DependencyAnalysis) => (
      this.getDependencyUpdateTarget(document, analysis, cached.catalogEditTargets)
    )

    return selectReviewAction(cached.analyses, basename(document.fileName), getTarget, supportsPlanning(), comparing)
  }

  async completeReview(
    document: vscode.TextDocument, cached: CachedAnalysis, action?: ReviewAction
  ): Promise<void> {
    if (action?.type === 'verify') {
      const text = this.#history.verification(document, cached.analyses, cached.lookupPolicy)

      if (text) await this.#plans.show('Update verification.md', text)

      return
    }

    if (action?.type === 'copy') {
      const analyses = action.analysis ? [action.analysis] : cached.analyses

      await this.#history.rememberCopy(document, cached, copyAgentBrief(analyses, basename(document.fileName)))

      return
    }

    this.#history.remember(document, cached.analyses, cached.catalogSnapshot)

    if (action) await this.applyReviewAction(document, cached, action)
  }

  async loadReview(document: vscode.TextDocument, comparing: boolean): Promise<CachedAnalysis | undefined> {
    const manifestName = basename(document.fileName)

    const analyses = await vscode.window.withProgress({
      cancellable: true,
      location: vscode.ProgressLocation.Notification,
      title: `Dep Beacon · Checking ${manifestName}`
    }, async (_progress, token) => {
      if (comparing) {
        this.#registryClient?.clear()

        this.#osvClient = undefined
      }

      const results = await this.analyzeDocument(document, true)

      return token.isCancellationRequested ? undefined : results
    })

    if (!analyses) return undefined

    const cached = this.#cache.get(document.uri.toString())

    if (cached?.analyses !== analyses || !this.isCurrentReview(document, cached)) {
      await vscode.window.showWarningMessage(STALE_REVIEW_MESSAGE)

      return undefined
    }

    if (cached.parseResult.errors.length) {
      await vscode.window.showWarningMessage(`Fix the syntax errors in ${manifestName} before reviewing dependencies.`)

      return undefined
    }

    if (!analyses.length && !comparing) {
      await vscode.window.showInformationMessage(`Dep Beacon found no dependencies in ${manifestName}.`)

      return undefined
    }

    return cached
  }

  isCurrentReview(document: vscode.TextDocument, cached: CachedAnalysis): boolean {
    const config = getDepBeaconConfig(document.uri)

    return config.enable && !document.isClosed && this.#cache.get(document.uri.toString()) === cached &&
      cached.fingerprint === createFingerprint(document, config)
  }

  async applyReviewAction(
    document: vscode.TextDocument, cached: CachedAnalysis, action: Exclude<ReviewAction, { type: 'copy' | 'verify' }>
  ): Promise<void> {
    if (action.type === 'update') {
      await this.updateDependency({ ...action.target, targetSpec: action.targetSpec })

      return
    }

    if (action.type === 'reveal') {
      const selection = toVscodeRange(action.analysis.dependency.specRange)

      await vscode.window.showTextDocument(document, { selection })

      return
    }

    const analyses = action.analysis ? [action.analysis] : cached.analyses
    const manifestName = basename(document.fileName)

    if (action.type === 'summary') await this.#plans.show('Update plan.md', formatUpdatePlan(analyses))
    else await planUpdatesWithAI({
      analyses,
      documents: this.#plans,
      isCurrent: () => this.isCurrentReview(document, cached),
      manifestName,
      selectedPackage: action.analysis?.dependency.packageName
    })
  }

  async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
    const config = getDepBeaconConfig(document.uri)

    if (!config.enable || !isSupportedDocument(document)) return undefined

    try {
      const analyses = await this.analyzeDocument(document)

      const analysis = analyses.find(candidate => toVscodeRange(candidate.dependency.nameRange).contains(position) ||
        toVscodeRange(candidate.dependency.specRange).contains(position))

      if (!analysis) return undefined

      const range = new vscode.Range(
        analysis.dependency.nameRange.startPosition.line,
        analysis.dependency.nameRange.startPosition.character,
        analysis.dependency.specRange.endPosition.line,
        analysis.dependency.specRange.endPosition.character
      )

      return new vscode.Hover(new vscode.MarkdownString(formatDependencyHover(analysis, 'VS Code')), range)
    } catch (error) {
      this.logError(error, `Failed to provide hover details for ${describeDocument(document)}.`)

      return undefined
    }
  }

  async provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range
  ): Promise<vscode.CodeAction[]> {
    const config = getDepBeaconConfig(document.uri)

    if (!config.enable || !isSupportedDocument(document)) return []

    try {
      const analyses = await this.analyzeDocument(document)
      const catalogTargets = this.#cache.get(document.uri.toString())?.catalogEditTargets ?? []

      const selectedAnalyses = analyses.filter(analysis => (
        toVscodeRange(analysis.dependency.nameRange).intersection(range) !== undefined ||
        toVscodeRange(analysis.dependency.specRange).intersection(range) !== undefined
      ))

      const bulkActions = selectedAnalyses.some(analysis => analysis.status === 'outdated' || analysis.status === 'vulnerable') ?
        await this.createBulkCodeActions(document, analyses, catalogTargets) :
        []

      const dependencyActions = await this.createDependencyCodeActions(document, selectedAnalyses, catalogTargets)

      return [...bulkActions, ...dependencyActions]
    } catch (error) {
      this.logError(error, `Failed to provide code actions for ${describeDocument(document)}.`)

      return []
    }
  }

  async createBulkCodeActions(
    document: vscode.TextDocument,
    analyses: readonly DependencyAnalysis[],
    catalogTargets: readonly CatalogEditTarget[]
  ): Promise<vscode.CodeAction[]> {
    const actions: vscode.CodeAction[] = []

    for (const [strategy, title] of [
      ['compatible', 'Update all compatible dependencies'],
      ['latest', 'Update all dependencies to latest']
    ] as const) {
      const update = await this.createBulkUpdateEdit(document, analyses, catalogTargets, strategy)

      if (!update) continue

      const action = new vscode.CodeAction(`Dep Beacon: ${title} (${update.count})`, vscode.CodeActionKind.QuickFix)

      action.edit = update.edit

      actions.push(action)
    }

    return actions
  }

  async createDependencyCodeActions(
    document: vscode.TextDocument,
    analyses: readonly DependencyAnalysis[],
    catalogTargets: readonly CatalogEditTarget[]
  ): Promise<vscode.CodeAction[]> {
    const actions: vscode.CodeAction[] = []

    for (const analysis of analyses) {
      const updateTarget = this.getDependencyUpdateTarget(document, analysis, catalogTargets)

      if (!updateTarget) continue

      for (const update of resolvedUpdateActions(analysis, updateTarget.spec)) {
        const catalogSuffix = isCatalogReference(analysis) ? ' in pnpm catalog' : ''

        const action = new vscode.CodeAction(
          `Dep Beacon: Update ${analysis.dependency.packageName} to ${update.title.toLowerCase()} (${update.targetSpec})${catalogSuffix}`, vscode.CodeActionKind.QuickFix
        )

        action.edit = await this.createUpdateEdit(document, updateTarget, update.targetSpec)

        action.isPreferred = update.kind === 'latest'

        actions.push(action)
      }
    }

    return actions
  }

  schedule(document: vscode.TextDocument, force = false, reason = 'scheduled refresh'): void {
    if (!isSupportedDocument(document)) return

    const key = document.uri.toString()
    const timer = this.#timers.get(key)

    if (timer) clearTimeout(timer)

    this.log(`Scheduled ${force ? 'forced ' : ''}analysis for ${describeDocument(document)} (${reason}).`)

    this.#timers.set(key, setTimeout(() => {
      this.#timers.delete(key)

      this.analyzeDocument(document, force).catch((error: unknown) => {
        this.logError(error, `Failed to analyze ${describeDocument(document)}.`)
      })
    }, 250))
  }

  log(message: string): void {
    const line = `[${new Date().toISOString()}] ${message}`

    this.#output.appendLine(line)

    this.appendFileLog(line)

    // eslint-disable-next-line no-console -- Mirrors extension output to the VS Code Debug Console.
    console.info(`[Dep Beacon] ${line}`)
  }

  logError(error: unknown, context?: string): void {
    if (context) this.log(context)

    const message = errorMessage(error)

    this.log(`Error: ${message}`)
  }

  clearCache(): void {
    this.clearCatalogData()

    this.#osvClient = undefined

    this.#registryClient?.clear()

    this.#registryClient = undefined

    this.#registryClientKey = undefined
  }

  refreshVisibleEditors(force = false, reason = 'visible editors changed'): void {
    const editors = vscode.window.visibleTextEditors
    const manifests = visibleManifests(editors)

    this.log(`Refresh requested for ${editors.length} visible editor(s) (${reason}).`)

    if (force) this.#output.show(true)

    if (editors.length === 0) {
      this.log('No visible editors to refresh.')

      return
    }

    for (const document of manifests) this.schedule(document, force, reason)

    if (!manifests.length) this.log('No supported package.json or pnpm-workspace.yaml editors are visible.')
  }

  async analyzeDocument(document: vscode.TextDocument, force = false): Promise<DependencyAnalysis[]> {
    const config = getDepBeaconConfig(document.uri)

    if (document.isClosed) return []

    if (!config.enable) {
      this.log(`Skipped ${describeDocument(document)} because depBeacon.enable is false.`)

      return []
    }

    if (!isSupportedDocument(document)) {
      this.log(`Skipped unsupported document during analysis: ${describeDocument(document)}.`)

      return []
    }

    const key = document.uri.toString()

    if (force) {
      clearTimeout(this.#timers.get(key))

      this.#timers.delete(key)
    }

    const fingerprint = createFingerprint(document, config)
    const reusableAnalysis = this.getReusableAnalysis(document, key, fingerprint, force)

    if (reusableAnalysis) return reusableAnalysis

    const id = Symbol()
    const request = this.runAnalysis(document, config, fingerprint, force, id)

    this.#inflightAnalyses.set(key, { fingerprint, id, request })

    try {
      return await request
    } finally {
      if (this.#inflightAnalyses.get(key)?.request === request) this.#inflightAnalyses.delete(key)
    }
  }

  getReusableAnalysis(
    document: vscode.TextDocument,
    key: string,
    fingerprint: string,
    force: boolean
  ): DependencyAnalysis[] | Promise<DependencyAnalysis[]> | undefined {
    const inflight = this.#inflightAnalyses.get(key)

    if (!force && inflight?.fingerprint === fingerprint) {
      this.log(`Reusing in-flight analysis for ${describeDocument(document)}.`)

      return inflight.request
    }

    const cached = this.#cache.get(key)

    if (!force && cached?.fingerprint === fingerprint && cached.expiresAt > Date.now()) {
      this.log(`Cache hit for ${describeDocument(document)} (${cached.analyses.length} dependencies).`)

      return cached.analyses
    }

    return undefined
  }

  async runAnalysis(
    document: vscode.TextDocument,
    config: DepBeaconConfig,
    fingerprint: string,
    force: boolean,
    id: symbol
  ): Promise<DependencyAnalysis[]> {
    this.log(`Analyzing ${describeDocument(document)}${force ? ' with cache bypass' : ''}.`)

    const parseResult = parseManifest(document.fileName, document.getText())

    this.log(`Parsed ${describeDocument(document)}: ${parseResult.dependencies.length} dependencies, ${parseResult.errors.length} parse error(s).`)

    const key = document.uri.toString()

    const isCurrent = (): boolean => !document.isClosed && this.#inflightAnalyses.get(key)?.id === id &&
      createFingerprint(document, getDepBeaconConfig(document.uri)) === fingerprint

    const catalogData = await this.loadCatalogWorkspaceData(document, parseResult)

    if (!isCurrent()) return []

    const context = projectContext({
      manifestPath: document.fileName,
      privatePackages: config.privatePackages,
      registryUrl: config.registryUrl,
      workspaceRoot: workspaceRoot(document)
    })

    const registryClient = this.getRegistryClient(config)
    const lookupPolicy: LookupPolicy = config.skipLookups ? () => 'skip' : context.lookupPolicy

    const analyses = await analyzeDependencies(parseResult.dependencies, {
      catalogSnapshot: catalogData.snapshot,
      lockfile: context.lockfile,
      lookupPolicy,
      includePrerelease: config.includePrerelease,
      osvClient: this.getOsvClient(),
      registryClient,
      registryUrl: config.registryUrl,
      vulnerabilities: config.checkVulnerabilities && context.allowAdvisories && !config.skipLookups
    })

    this.log(`Analyzed ${describeDocument(document)}: ${analyses.length} dependency signal(s).`)

    if (!isCurrent()) {
      this.log(`Analysis result for ${describeDocument(document)} was superseded; skipped editor updates.`)

      return []
    }

    this.#cache.set(key, {
      analyses,
      catalogEditTargets: catalogData.editTargets,
      catalogSnapshot: catalogData.snapshot,
      lookupPolicy,
      expiresAt: Date.now() + (config.cacheTtlMinutes * 60 * 1000),
      fingerprint,
      parseResult
    })

    this.updateDiagnostics(document.uri, parseResult, analyses)

    this.updateVisibleDecorations()

    this.#onDidChangeCodeLenses.fire()

    return analyses
  }

  createCodeLenses(
    document: vscode.TextDocument,
    analysis: DependencyAnalysis,
    catalogTargets: readonly CatalogEditTarget[]
  ): vscode.CodeLens[] {
    const nameRange = toCodeLensRange(analysis.dependency.nameRange)
    const specRange = toCodeLensRange(analysis.dependency.specRange)
    const updateTarget = this.getDependencyUpdateTarget(document, analysis, catalogTargets)
    const actions = updateTarget ? resolvedUpdateActions(analysis, updateTarget.spec) : []
    const lenses = this.packageLinks(analysis, nameRange)

    if (!updateTarget) return lenses

    if (actions.length === 1) {
      const action = actions[0]

      if (!action) return lenses

      lenses.push(new vscode.CodeLens(specRange, {
        arguments: [{
          ...updateTarget,
          targetSpec: action.targetSpec
        } satisfies UpdateDependencyArgs],
        command: 'depBeacon.updateDependency',
        title: updateLensTitle(analysis, actions),
        tooltip: isCatalogReference(analysis) ? 'Update the shared pnpm catalog' : 'Update this dependency range'
      }))
    } else if (actions.length > 1) {
      lenses.push(new vscode.CodeLens(specRange, {
        arguments: [{
          ...updateTarget,
          actions,
          packageName: analysis.dependency.packageName
        } satisfies PickDependencyUpdateArgs],
        command: 'depBeacon.pickDependencyUpdate',
        title: updateLensTitle(analysis, actions),
        tooltip: isCatalogReference(analysis) ? 'Update the shared pnpm catalog' : 'Update this dependency range'
      }))
    }

    return lenses
  }

  packageLinks(analysis: DependencyAnalysis, nameRange: vscode.Range): vscode.CodeLens[] {
    if (analysis.privatePackage || !analysis.packageUrl) return []

    return [new vscode.CodeLens(nameRange, {
      arguments: [analysis.packageUrl],
      command: 'depBeacon.openPackage',
      title: '$(link-external) npm',
      tooltip: `Open ${analysis.registry?.name ?? analysis.dependency.packageName} on npm`
    })]
  }

  async createUpdateEdit(
    currentDocument: vscode.TextDocument,
    target: DependencyUpdateTarget,
    targetSpec: string
  ): Promise<vscode.WorkspaceEdit> {
    const uri = vscode.Uri.parse(target.uri)

    const targetDocument = uri.toString() === currentDocument.uri.toString() ?
      currentDocument :
      await this.openCatalogDocument(uri)

    const range = new vscode.Range(
      target.range.start.line, target.range.start.character, target.range.end.line, target.range.end.character
    )

    const edit = new vscode.WorkspaceEdit()

    edit.replace(uri, range, formatReplacement(targetDocument.getText(range), targetSpec))

    return edit
  }

  async createBulkUpdateEdit(
    document: vscode.TextDocument,
    analyses: readonly DependencyAnalysis[],
    catalogTargets: readonly CatalogEditTarget[],
    strategy: BulkUpdateStrategy
  ): Promise<BulkUpdateEdit | undefined> {
    const edit = new vscode.WorkspaceEdit()
    const editedRanges = new Set<string>()
    const documents = new Map<string, vscode.TextDocument>([[document.uri.toString(), document]])
    let count = 0

    for (const analysis of analyses) {
      const target = this.getDependencyUpdateTarget(document, analysis, catalogTargets)

      if (!target) continue

      const targetSpec = bulkUpdateSpec(analysis, target.spec, strategy)

      if (!targetSpec) continue

      const key = [
        target.uri,
        target.range.start.line,
        target.range.start.character,
        target.range.end.line,
        target.range.end.character
      ].join(':')

      if (editedRanges.has(key)) continue

      editedRanges.add(key)

      const uri = vscode.Uri.parse(target.uri)
      let targetDocument = documents.get(target.uri)

      if (!targetDocument) {
        targetDocument = await this.openCatalogDocument(uri)

        documents.set(target.uri, targetDocument)
      }

      const range = new vscode.Range(
        target.range.start.line, target.range.start.character, target.range.end.line, target.range.end.character
      )

      edit.replace(uri, range, formatReplacement(targetDocument.getText(range), targetSpec))

      count += 1
    }

    return count > 0 ? { count, edit } : undefined
  }

  getDependencyUpdateTarget(
    document: vscode.TextDocument,
    analysis: DependencyAnalysis,
    catalogTargets: readonly CatalogEditTarget[]
  ): DependencyUpdateTarget | undefined {
    if (!isCatalogReference(analysis)) return dependencyTarget(document, analysis.dependency)

    const catalogName = catalogReferenceName(analysis.dependency.spec)

    for (let index = catalogTargets.length - 1; index >= 0; index -= 1) {
      const target = catalogTargets[index]

      if (!target) continue

      if (
        target.packageName === analysis.dependency.packageName &&
        catalogNamesEqual(target.catalogName, catalogName)
      ) {
        return target
      }
    }

    return undefined
  }

  async pickDependencyUpdate(args: PickDependencyUpdateArgs): Promise<void> {
    type UpdateQuickPickItem = vscode.QuickPickItem & {
      action: ResolvedUpdateAction
    }

    const items: UpdateQuickPickItem[] = args.actions.map(action => ({
      action,
      description: `${args.spec} → ${action.targetSpec}`,
      label: `$(arrow-up) ${action.title}`
    }))

    const selection = await vscode.window.showQuickPick(items, {
      matchOnDescription: true,
      placeHolder: 'Choose a version',
      title: `Update ${args.packageName} in ${vscode.workspace.asRelativePath(vscode.Uri.parse(args.uri), false)}`
    })

    if (!selection) return

    await this.updateDependency({ ...args, targetSpec: selection.action.targetSpec })
  }

  async loadCatalogWorkspaceData(
    document: vscode.TextDocument, manifest: ManifestParseResult
  ): Promise<CatalogWorkspaceData> {
    const empty = { editTargets: [], snapshot: collectCatalogSnapshot([]) }

    if (isWorkspaceManifestDocument(document)) {
      return { editTargets: catalogEditTargets(document, manifest), snapshot: manifest.catalogs }
    }

    if (!manifest.dependencies.some(item => item.spec.startsWith('catalog:'))) return empty

    const path = nearestCatalog(document)

    if (!path) return empty

    try {
      const file = await this.openCatalogDocument(vscode.Uri.file(path))
      const catalog = parseManifest(file.fileName, file.getText())

      if (!catalog.errors.length) {
        return { editTargets: catalogEditTargets(file, catalog), snapshot: catalog.catalogs }
      }
    } catch {
      this.log('Could not open the project catalog.')
    }

    return empty
  }

  clearCatalogData(): void {
    this.#cache.clear()

    this.#inflightAnalyses.clear()

    this.#diagnostics.clear()

    this.updateVisibleDecorations()

    this.#onDidChangeCodeLenses.fire()
  }

  async openCatalogDocument(uri: vscode.Uri): Promise<vscode.TextDocument> {
    const key = uri.toString()

    this.#catalogDiscoveryUris.add(key)

    try {
      return await vscode.workspace.openTextDocument(uri)
    } finally {
      setTimeout(() => {
        this.#catalogDiscoveryUris.delete(key)
      }, 0)
    }
  }

  updateDiagnostics(uri: vscode.Uri, parseResult: ManifestParseResult, analyses: readonly DependencyAnalysis[]): void {
    const diagnostics = [
      ...parseResult.errors.flatMap(error => error.range ?
        [new vscode.Diagnostic(toVscodeRange(error.range), error.message, vscode.DiagnosticSeverity.Error)] :
        []),
      ...analyses.flatMap(analysis => {
        const severity = diagnosticSeverity(analysis)

        if (severity === undefined) return []

        const diagnostic = new vscode.Diagnostic(
          toVscodeRange(analysis.dependency.specRange), analysis.message, severity
        )

        diagnostic.code = analysis.status

        diagnostic.source = 'Dep Beacon'

        return [diagnostic]
      })
    ]

    this.#diagnostics.set(uri, diagnostics)

    this.log(`Updated diagnostics for ${vscode.workspace.asRelativePath(uri, false)}: ${diagnostics.length} diagnostic(s).`)
  }

  updateVisibleDecorations(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      const config = getDepBeaconConfig(editor.document.uri)

      for (const decorationType of Object.values(this.#decorationTypes)) {
        editor.setDecorations(decorationType, [])
      }

      if (!config.enable || !config.showInlineStatus || !isSupportedDocument(editor.document)) continue

      const cached = this.#cache.get(editor.document.uri.toString())

      if (!cached) continue

      const groups: Record<DecorationTone, vscode.DecorationOptions[]> = {
        green: [],
        muted: [],
        orange: [],
        red: [],
        yellow: []
      }

      for (const analysis of cached.analyses) {
        const position = analysis.dependency.specRange.endPosition
        const range = new vscode.Range(position.line, position.character, position.line, position.character)

        groups[reviewSignal(analysis).tone].push({
          range,
          renderOptions: {
            after: {
              contentText: formatDependencyHint(analysis)
            }
          }
        })
      }

      for (const [tone, decorations] of Object.entries(groups) as [DecorationTone, vscode.DecorationOptions[]][]) {
        editor.setDecorations(this.#decorationTypes[tone], decorations)
      }
    }
  }

  getOsvClient(): OsvClient {
    this.#osvClient ??= new OsvClient()

    return this.#osvClient
  }

  getRegistryClient(config: DepBeaconConfig): NpmRegistryClient {
    const cacheTtlMs = config.cacheTtlMinutes * 60 * 1000
    const key = `${config.registryUrl}:${cacheTtlMs}`

    if (this.#registryClient && this.#registryClientKey === key) return this.#registryClient

    this.#registryClient = new NpmRegistryClient({
      cacheTtlMs,
      registryUrl: config.registryUrl
    })

    this.#registryClientKey = key

    return this.#registryClient
  }

  async updateDependency(args: UpdateDependencyArgs): Promise<void> {
    const uri = vscode.Uri.parse(args.uri)
    const document = await vscode.workspace.openTextDocument(uri)
    const editor = await vscode.window.showTextDocument(document)

    const range = new vscode.Range(
      args.range.start.line, args.range.start.character, args.range.end.line, args.range.end.character
    )

    const currentText = document.getText(range)

    if (editor.document !== document || !isCurrentTarget(document, args) ||
      currentText !== formatReplacement(currentText, args.spec)) {
      await vscode.window.showWarningMessage('The dependency range changed. Refresh Dep Beacon and try again.')

      return
    }

    const replacement = formatReplacement(currentText, args.targetSpec)

    this.log(`Updating dependency in ${describeDocument(document)} to ${args.targetSpec}.`)

    // TextEditor.edit applies only to the document version used to build the edit.
    const applied = await editor.edit(edit => {
      edit.replace(range, replacement)
    })

    if (!applied) {
      await vscode.window.showErrorMessage('Dep Beacon could not update the dependency range.')

      return
    }

    if (document.isClosed || document.version !== args.version + 1) {
      await vscode.window.showWarningMessage('The manifest changed during the update. Review it before saving.')

      return
    }

    await document.save()

    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport)

    for (const visibleEditor of vscode.window.visibleTextEditors) {
      this.schedule(visibleEditor.document, true, 'dependency updated')
    }
  }

  async sortCurrentManifest(): Promise<void> {
    const editor = vscode.window.activeTextEditor

    if (!editor || basename(editor.document.fileName) !== 'package.json') {
      await vscode.window.showInformationMessage('Open package.json to sort dependency sections.')

      return
    }

    try {
      const sorted = sortPackageJsonDependencies(editor.document.getText())

      const fullRange = new vscode.Range(
        editor.document.positionAt(0), editor.document.positionAt(editor.document.getText().length)
      )

      await editor.edit(editBuilder => {
        editBuilder.replace(fullRange, sorted)
      })

      await editor.document.save()

      this.log(`Sorted dependency sections in ${describeDocument(editor.document)}.`)

      this.schedule(editor.document, true, 'manifest sorted')
    } catch (error) {
      this.logError(error, 'Failed to sort package.json.')

      await vscode.window.showErrorMessage(`Dep Beacon could not sort package.json: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async togglePrerelease(): Promise<void> {
    const config = getDepBeaconConfig()

    await vscode.workspace.getConfiguration('depBeacon').update('includePrerelease', !config.includePrerelease, vscode.ConfigurationTarget.Workspace)

    this.log(`Prerelease checks ${config.includePrerelease ? 'disabled' : 'enabled'} by command.`)

    await vscode.window.showInformationMessage(`Dep Beacon prerelease checks ${config.includePrerelease ? 'disabled' : 'enabled'}.`)
  }

  async openDocs(): Promise<void> {
    const config = getDepBeaconConfig()

    this.log(`Opening documentation: ${config.docsUrl}.`)

    await vscode.env.openExternal(vscode.Uri.parse(config.docsUrl))
  }

  async runInstallOnSave(document: vscode.TextDocument): Promise<void> {
    const config = getDepBeaconConfig(document.uri)

    if (!config.enable || !config.runInstallOnSave || !isSupportedDocument(document)) return

    this.log(`Install-on-save triggered for ${describeDocument(document)}.`)

    await this.runInstall(document)
  }

  async runInstall(document: vscode.TextDocument | undefined): Promise<void> {
    const folder = document ? vscode.workspace.getWorkspaceFolder(document.uri) : vscode.workspace.workspaceFolders?.[0]

    if (!folder) {
      await vscode.window.showInformationMessage('Open a workspace folder before running install.')

      return
    }

    const manager = await resolvePackageManager(folder.uri, getDepBeaconConfig(folder.uri).packageManager)
    const terminalName = `Dep Beacon ${manager}`

    this.log(`Starting ${manager} install in ${folder.uri.fsPath}.`)

    const existing = vscode.window.terminals.find(t => t.name === terminalName && t.exitStatus === undefined)
    const terminal = existing ?? vscode.window.createTerminal({ cwd: folder.uri.fsPath, name: terminalName })

    terminal.show()

    if (existing) terminal.sendText(`cd "${folder.uri.fsPath}"`)

    terminal.sendText(`${manager} install`)
  }
}

const reportActivationError = (error: unknown): never => {
  const message = errorMessage(error)
  const line = `[${new Date().toISOString()}] Activation failed.`
  const output = vscode.window.createOutputChannel('Dep Beacon', { log: true })

  output.appendLine(line)

  output.appendLine(message)

  output.show(true)

  // eslint-disable-next-line no-console -- Activation errors can happen before the output channel is visible.
  console.error(`[Dep Beacon] ${line}`)

  // eslint-disable-next-line no-console -- Keep the original stack trace in the VS Code Debug Console.
  console.error(message)

  throw error
}

export const activate = (context: vscode.ExtensionContext): void => {
  try {
    const controller = new DepBeaconController(context)

    controller.refreshVisibleEditors(false, 'extension activation')
  } catch (error) {
    reportActivationError(error)
  }
}

export const deactivate = (): undefined => undefined
