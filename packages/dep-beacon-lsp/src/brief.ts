import {
  closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, statSync
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

import {
  analyzeDependencies,
  type CatalogSnapshot,
  type DependencyAnalysis,
  type FetchLike,
  formatAgentBrief,
  formatUpdatePlan,
  formatVerification,
  isNpmPackageName,
  isSupportedManifestPath,
  type ManifestParseResult,
  normalizeDependencySpec,
  NpmRegistryClient,
  OsvClient,
  parseManifest,
  projectContext
} from '@santi020k/dep-beacon-core'

import { findWorkspaceManifestPath } from './workspace.js'

export const help = `Dep Beacon
  dep-beacon-lsp --stdio
  dep-beacon-lsp --brief [manifest] [options]
  dep-beacon-lsp --plan [manifest] [options]
  dep-beacon-lsp --mcp --workspace /absolute/path [options]
  dep-beacon-lsp --mcp-config codex|claude|cursor|vscode|zed [options]

Use --brief to print a dependency review for package.json (default),
pnpm-workspace.yaml or pnpm-workspace.yml. Run from the workspace root
to resolve pnpm catalogs and find matching npm or pnpm lockfile entries.
Use --plan for a grouped upgrade plan without a model.

Use --mcp for a read-only MCP server over standard input and output. Choose
a workspace at startup. Tools can request a relative manifest path within
that workspace and optionally filter by an exact dependency name.
Review or plan before calling verify_updates in the same session.
Use --mcp-config from the project root to print local configuration.
It does not write files. Merge the output into your client settings.

Reviews read saved files. The MCP client receives the brief and may
share it with a model. By default, package names go to https://registry.npmjs.org
and names with versions go to https://api.osv.dev. Use --no-osv to disable
advisories. --registry-url URL sets a registry and disables public advisory
lookups for custom endpoints. Registry rules in .npmrc and pnpm workspace
files restrict lookups. No credentials are loaded into requests.
Use --exclude @scope or --exclude name to omit private packages from
requests and briefs. Repeat as needed, or set DEP_BEACON_PRIVATE_PACKAGES
to a comma-separated list. Unmarked names can still be shared.`

export class BriefError extends Error {}

interface ReviewOptions {
  cwd: string
  privatePackages?: string[]
  registryUrl?: string
  restricted: boolean
  signal?: AbortSignal
  vulnerabilities: boolean
}

type ReviewMode = 'plan' | 'review' | 'verify'

type WorkspaceReviewer = (
  manifest?: string, packageName?: string, mode?: ReviewMode, signal?: AbortSignal
) => Promise<string>

const checkCancellation = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new BriefError('Dependency review cancelled.')
}

const lookupOptions = {
  exclude: { multiple: true, type: 'string' },
  'no-osv': { type: 'boolean' },
  'registry-url': { type: 'string' }
} as const

const validateExclusions = (names: string[] = []): string[] => {
  for (const name of names) {
    if (name === '*' || isNpmPackageName(name) || /^@[a-z0-9_-][a-z0-9._-]*(?:\/\*)?$/iu.test(name)) continue

    throw new BriefError('Use an exact package name or scope with --exclude.')
  }

  return names
}

const validateRegistry = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined

  const message = 'Use an HTTP or HTTPS registry URL without credentials, query or fragment.'

  if (!URL.canParse(value)) throw new BriefError(message)

  const url = new URL(value)
  const validScheme = url.protocol === 'https:' || url.protocol === 'http:'

  if (!validScheme || url.username || url.password || url.search || url.hash) throw new BriefError(message)

  return url.href
}

const parseBriefArguments = (args: string[]) => {
  try {
    return parseArgs({ allowPositionals: true, args, options: lookupOptions })
  } catch {
    throw new BriefError('Invalid brief options. Run dep-beacon-lsp --help for usage.')
  }
}

const parseWorkspaceArguments = (args: string[]) => {
  try {
    const { tokens, values } = parseArgs({
      args,
      options: { ...lookupOptions, workspace: { type: 'string' }, 'zed-worktree': { type: 'boolean' } },
      tokens: true
    })

    const flags = tokens.filter(token => token.kind === 'option').map(token => token.name).filter(name => name !== 'exclude')

    if (flags.length === new Set(flags).size && !(values['zed-worktree'] && values.workspace !== undefined)) {
      return values
    }
  } catch {
    // Invalid arguments can include a private path or registry credentials.
  }

  throw new BriefError('Invalid MCP options. Run dep-beacon-lsp --help for usage.')
}

const workspaceRoot = (path: string | undefined): string => {
  try {
    if (path && isAbsolute(path) && statSync(path).isDirectory()) return realpathSync(path)
  } catch {
    // Report the same message for missing and inaccessible directories.
  }

  throw new BriefError('Set --workspace to the absolute path of an existing directory.')
}

const zedWorktreeRoot = (): string => {
  // Only the managed adapter opts into Zed's local stdio working directory.
  // Refuse inherited directories that would expose the user's entire home.
  const directory = workspaceRoot(process.cwd())
  const home = relative(directory, workspaceRoot(homedir()))

  if (resolve(directory, '..') === directory || (!isAbsolute(home) && home.split(sep)[0] !== '..')) {
    throw new BriefError('Open a local project folder in Zed or configure an explicit MCP workspace.')
  }

  return directory
}

const workspaceManifestPath = (root: string, manifest: string): string => {
  const path = manifest.replaceAll('\\', '/')

  if (path.startsWith('/') || path.includes(':') || path.includes('\0') ||
    path.split('/').includes('..') || !isSupportedManifestPath(path)) {
    throw new BriefError('Choose a relative path to package.json, pnpm-workspace.yaml or pnpm-workspace.yml inside the workspace.')
  }

  return resolve(root, path)
}

const readWorkspaceFile = (path: string, root: string): string => {
  const actual = realpathSync(path)
  const local = relative(root, actual)

  if (isAbsolute(local) || local.split(sep)[0] === '..' || basename(actual) !== basename(path)) {
    throw new BriefError('The manifest must resolve to a supported file inside the workspace.')
  }

  const expected = statSync(actual)

  if (!expected.isFile()) throw new BriefError('Choose a regular manifest file.')

  // Check the opened descriptor too, in case the file changed between resolution and opening.
  const descriptor = openSync(actual, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)

  try {
    const opened = fstatSync(descriptor)

    if (opened.dev !== expected.dev || opened.ino !== expected.ino || realpathSync(actual) !== actual) {
      throw new BriefError('The manifest changed while opening. Try again.')
    }

    return readFileSync(descriptor, 'utf8')
  } finally {
    closeSync(descriptor)
  }
}

const readManifest = (path: string, options: ReviewOptions): ManifestParseResult => {
  let text: string

  try {
    text = options.restricted ? readWorkspaceFile(path, options.cwd) : readFileSync(path, 'utf8')
  } catch (error) {
    if (error instanceof BriefError) throw error

    throw new BriefError(`Could not read ${basename(path)}.`)
  }

  const manifest = parseManifest(path, text)

  if (manifest.errors.length) throw new BriefError(`Fix parse errors in ${basename(path)} and try again.`)

  return manifest
}

const readCatalogs = (manifest: ManifestParseResult, path: string, options: ReviewOptions): CatalogSnapshot => {
  if (manifest.source !== 'package-json' || !manifest.dependencies.some(item => item.spec.startsWith('catalog:'))) {
    return manifest.catalogs
  }

  const workspace = findWorkspaceManifestPath(path, [options.cwd], candidate => (
    options.restricted ? lstatSync(candidate, { throwIfNoEntry: false }) !== undefined : existsSync(candidate)
  ))

  return workspace ? readManifest(workspace, options).catalogs : manifest.catalogs
}

const reviewClients = ({ registryUrl, signal }: ReviewOptions) => {
  if (!signal) return {}

  const request: FetchLike = (input, init) => {
    signal.throwIfAborted()

    // Keep the clients' per-request deadlines alongside the MCP cancellation.
    return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })
  }

  return {
    osvClient: new OsvClient({ fetch: request }),
    registryClient: new NpmRegistryClient({ fetch: request, registryUrl })
  }
}

const review = async (path: string, options: ReviewOptions, packageName?: string, allowRemoval = false) => {
  const manifest = readManifest(path, options)

  if (packageName !== undefined) {
    manifest.dependencies = manifest.dependencies.filter(entry => entry.packageName === packageName)

    if (!allowRemoval && !manifest.dependencies.length) throw new BriefError('The requested dependency is not declared in this manifest.')
  }

  const catalogSnapshot = readCatalogs(manifest, path, options)

  for (const entry of manifest.dependencies) {
    const normalized = normalizeDependencySpec(entry, catalogSnapshot)

    if (normalized.protocol !== 'unsupported' && !isNpmPackageName(normalized.packageName)) {
      throw new BriefError(`Check the package name or npm alias on line ${entry.nameRange.startPosition.line + 1}.`)
    }
  }

  const context = projectContext({
    manifestPath: path,
    privatePackages: options.privatePackages,
    registryUrl: options.registryUrl,
    workspaceRoot: options.cwd
  })

  const analyses = await analyzeDependencies(manifest.dependencies, {
    ...context,
    ...reviewClients(options),
    catalogSnapshot,
    registryUrl: options.registryUrl,
    vulnerabilities: options.vulnerabilities && context.allowAdvisories
  })

  return { analyses, catalogSnapshot, lookupPolicy: context.lookupPolicy }
}

export const createBrief = async (args: string[], cwd: string, mode: 'plan' | 'review' = 'review'): Promise<string> => {
  const { positionals, values } = parseBriefArguments(args)
  const path = resolve(cwd, positionals[0] ?? 'package.json')

  if (positionals.length > 1 || !isSupportedManifestPath(path)) {
    throw new BriefError('Choose one package.json, pnpm-workspace.yaml or pnpm-workspace.yml file.')
  }

  const { analyses } = await review(path, {
    cwd,
    privatePackages: validateExclusions(values.exclude),
    registryUrl: validateRegistry(values['registry-url']),
    restricted: false,
    vulnerabilities: !values['no-osv']
  })

  return mode === 'plan' ? formatUpdatePlan(analyses) : formatAgentBrief(analyses, basename(path))
}

export const createWorkspaceReviewer = (args: string[]): WorkspaceReviewer => {
  const values = parseWorkspaceArguments(args)

  const options = {
    cwd: values['zed-worktree'] ? zedWorktreeRoot() : workspaceRoot(values.workspace),
    privatePackages: validateExclusions(values.exclude),
    registryUrl: validateRegistry(values['registry-url']),
    restricted: true,
    vulnerabilities: !values['no-osv']
  }

  // Only explicit reviews and plans establish a baseline. Keep these scoped to
  // one stdio session and omit registry metadata, which can be very large.
  const baselines = new Map<string, { analysis: DependencyAnalysis, target: string }[]>()

  return async (manifest = 'package.json', packageName, mode = 'review', signal) => {
    try {
      checkCancellation(signal)

      const path = workspaceManifestPath(options.cwd, manifest)
      const key = JSON.stringify([path, packageName])
      const previous = baselines.get(key)

      if (mode === 'verify') {
        if (!previous) {
          throw new BriefError('Review or plan this same manifest and package in the current session before verifying.')
        }

        const { analyses, lookupPolicy } = await review(path, { ...options, signal }, packageName, true)

        checkCancellation(signal)

        const before = previous.map(({ analysis, target }) => (
          lookupPolicy(analysis.dependency.packageName) === 'allow' && lookupPolicy(target) === 'allow' ?
            analysis :
            { ...analysis, privatePackage: true }
        ))

        return formatVerification(before, analyses)
      }

      const { analyses, catalogSnapshot } = await review(path, { ...options, signal }, packageName)

      // Clients can return an unavailable result on abort. Never evict or
      // replace a baseline after the caller has cancelled this request.
      checkCancellation(signal)

      baselines.delete(key)

      if (baselines.size >= 24) baselines.delete(baselines.keys().next().value ?? '')

      baselines.set(key, analyses.map(item => ({
        analysis: { ...item, registry: undefined },
        target: normalizeDependencySpec(item.dependency, catalogSnapshot).packageName
      })))

      return mode === 'plan' ? formatUpdatePlan(analyses) : formatAgentBrief(analyses, basename(path))
    } catch (error) {
      if (error instanceof BriefError) throw error

      throw new BriefError('Could not review this manifest.')
    }
  }
}
