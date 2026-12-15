import { createLockfileLookup, type LockfileLookup } from './lockfile.js'
import { getOsvQueryKey, OsvClient } from './osv.js'
import { createNpmPackageUrl, NpmRegistryClient } from './registry.js'
import type {
  AnalyzeDependencyOptions,
  AnalyzeManyOptions,
  DependencyAnalysis,
  DependencyEntry,
  DependencyStatus,
  DependencyUpdateTargets,
  NpmPackageMetadata,
  OsvQuery,
  RegistryLookupError,
  VulnerabilitySummary
} from './types.js'
import {
  computeUpdateTargets,
  getDependencyStatus,
  getInvalidSpecMessage,
  type NormalizedDependencySpec,
  normalizeDependencySpec,
  specLooksPublished,
  specSatisfiesLatest
} from './versions.js'

const createProtocolAnalysis = (
  dependency: DependencyEntry,
  displaySpec: string,
  message: string
): DependencyAnalysis => ({
  dependency,
  displaySpec,
  exists: true,
  isLatestSatisfied: false,
  message,
  packageUrl: createNpmPackageUrl(dependency.packageName),
  status: 'protocol',
  targets: {}
})

const unsupportedProtocolMessage = (dependency: DependencyEntry): string => dependency.spec.startsWith('catalog:') ?
  'This dependency uses a catalog reference that could not be resolved from pnpm-workspace.yaml.' :
  'This dependency uses a local, workspace, git, or URL protocol, so Dep Beacon does not query npm for it.'

const createEmptyRangeAnalysis = (
  dependency: DependencyEntry,
  displaySpec: string,
  packageName: string
): DependencyAnalysis => ({
  dependency,
  displaySpec,
  exists: false,
  isLatestSatisfied: false,
  message: 'This dependency has an empty version range.',
  packageUrl: createNpmPackageUrl(packageName),
  status: 'invalid',
  targets: {}
})

const lookupFailureStatus = (error: RegistryLookupError): DependencyStatus => error.code === 'not-found' ? 'missing' : 'unavailable'

const createLookupFailureAnalysis = (
  dependency: DependencyEntry,
  displaySpec: string,
  packageName: string,
  error: RegistryLookupError
): DependencyAnalysis => ({
  dependency,
  displaySpec,
  exists: false,
  isLatestSatisfied: false,
  message: error.message,
  packageUrl: createNpmPackageUrl(packageName),
  status: lookupFailureStatus(error),
  targets: {}
})

const createInvalidTargetAnalysis = (
  dependency: DependencyEntry,
  displaySpec: string,
  packageName: string,
  range: string,
  metadata: NpmPackageMetadata,
  targets: DependencyUpdateTargets
): DependencyAnalysis => ({
  dependency,
  displaySpec,
  exists: false,
  isLatestSatisfied: false,
  message: getInvalidSpecMessage(range),
  packageUrl: createNpmPackageUrl(packageName),
  registry: metadata,
  status: 'invalid',
  targets
})

const withVulnerability = (
  analysis: DependencyAnalysis,
  vulnerability: VulnerabilitySummary | undefined
): DependencyAnalysis => {
  if (!vulnerability) return analysis

  const status = getDependencyStatus({
    exists: analysis.exists,
    isLatestSatisfied: analysis.isLatestSatisfied,
    statusBeforeVulnerability: analysis.status,
    vulnerability
  })

  const label = vulnerability.severity === 'unknown' ? 'known' : vulnerability.severity

  return {
    ...analysis,
    message: `${analysis.message} OSV reports ${label} vulnerability data for this version.`,
    status: analysis.status === 'invalid' ? 'invalid' : status,
    vulnerability
  }
}

const createVersionMessage = (
  exists: boolean,
  isLatestSatisfied: boolean,
  latestMessage: string
): string => {
  if (!exists) return `The declared version floor is not published. ${latestMessage}`

  if (isLatestSatisfied) return `Current range accepts the latest published version. ${latestMessage}`

  return `A newer version is available. ${latestMessage}`
}

const createVersionAnalysis = (
  args: {
    dependency: DependencyEntry
    displaySpec: string
    includePrerelease: boolean
    metadata: NpmPackageMetadata
    packageName: string
    range: string
    targets: DependencyUpdateTargets
    vulnerability?: VulnerabilitySummary
  }
): DependencyAnalysis => {
  const exists = specLooksPublished(args.range, args.metadata)
  const isLatestSatisfied = specSatisfiesLatest(args.range, args.targets.latest, args.includePrerelease, args.metadata)

  const status = getDependencyStatus({
    exists,
    isLatestSatisfied,
    statusBeforeVulnerability: exists ? 'outdated' : 'missing',
    vulnerability: args.vulnerability
  })

  const latestMessage = args.targets.latest ? `Latest is ${args.targets.latest}.` : 'No latest npm version was found.'
  const message = createVersionMessage(exists, isLatestSatisfied, latestMessage)

  return withVulnerability({
    dependency: args.dependency,
    displaySpec: args.displaySpec,
    exists,
    isLatestSatisfied,
    message,
    packageUrl: createNpmPackageUrl(args.packageName),
    registry: args.metadata,
    status,
    targets: args.targets
  }, args.vulnerability)
}

interface AnalysisOptions extends AnalyzeDependencyOptions {
  registryClient?: NpmRegistryClient
  vulnerability?: VulnerabilitySummary
}

const analyzeVersion = async (
  dependency: DependencyEntry,
  normalized: NormalizedDependencySpec,
  options: AnalysisOptions
): Promise<DependencyAnalysis> => {
  const includePrerelease = options.includePrerelease ?? false

  if (normalized.protocol === 'unsupported') {
    return createProtocolAnalysis(
      dependency, normalized.displaySpec, unsupportedProtocolMessage(dependency)
    )
  }

  const range = normalized.spec.trim()

  if (range.length === 0) {
    return createEmptyRangeAnalysis(dependency, normalized.displaySpec, normalized.packageName)
  }

  const registryClient = options.registryClient ?? new NpmRegistryClient({ registryUrl: options.registryUrl })
  const lookup = await registryClient.getPackage(normalized.packageName)

  if (!lookup.ok) {
    return createLookupFailureAnalysis(dependency, normalized.displaySpec, normalized.packageName, lookup.error)
  }

  const targets = computeUpdateTargets(range, lookup.metadata, includePrerelease)

  if (!targets.current) {
    return createInvalidTargetAnalysis(
      dependency, normalized.displaySpec, normalized.packageName, range, lookup.metadata, targets
    )
  }

  return createVersionAnalysis({
    dependency,
    displaySpec: normalized.displaySpec,
    includePrerelease,
    metadata: lookup.metadata,
    packageName: normalized.packageName,
    range,
    targets,
    vulnerability: options.vulnerability
  })
}

const lookupPolicyFor = (
  dependency: DependencyEntry,
  normalized: NormalizedDependencySpec,
  options: AnalysisOptions
) => {
  const declaredPolicy = options.lookupPolicy?.(dependency.packageName)

  const targetPolicy = normalized.packageName === dependency.packageName ?
    declaredPolicy :
    options.lookupPolicy?.(normalized.packageName)

  if (declaredPolicy === 'skip' || targetPolicy === 'skip') return 'skip'

  return declaredPolicy === 'private' || targetPolicy === 'private' ? 'private' : 'allow'
}

const analyzeWithContext = async (
  dependency: DependencyEntry,
  normalized: NormalizedDependencySpec,
  options: AnalysisOptions,
  lookup?: LockfileLookup
): Promise<DependencyAnalysis> => {
  const policy = lookupPolicyFor(dependency, normalized, options)

  if (policy === 'skip') {
    return {
      ...createProtocolAnalysis(
        dependency, normalized.displaySpec, 'Private package. Registry and advisory lookups skipped.'
      ),
      packageUrl: '',
      privatePackage: true
    }
  }

  const restricted = policy === 'private'

  const analysis = await analyzeVersion(
    dependency, normalized, restricted ? { ...options, vulnerability: undefined } : options
  )

  const version = lookup?.(dependency, normalized)

  if (version) analysis.lockedVersion = version

  if (restricted) {
    analysis.privatePackage = true

    analysis.packageUrl = ''
  }

  return analysis
}

export const analyzeDependency = (
  dependency: DependencyEntry,
  options: AnalysisOptions = {}
): Promise<DependencyAnalysis> => analyzeWithContext(
  dependency,
  normalizeDependencySpec(dependency, options.catalogSnapshot),
  options,
  createLockfileLookup(options.lockfile)
)

const MAX_CONCURRENT_REGISTRY_LOOKUPS = 8

const analyzeWithConcurrencyLimit = async (
  inputs: readonly { dependency: DependencyEntry, normalized: NormalizedDependencySpec }[],
  options: AnalysisOptions & { registryClient: NpmRegistryClient }
): Promise<DependencyAnalysis[]> => {
  const analyses = new Array<DependencyAnalysis>(inputs.length)
  const lookup = createLockfileLookup(options.lockfile)
  let nextIndex = 0

  const worker = async (): Promise<void> => {
    while (nextIndex < inputs.length) {
      const index = nextIndex
      const input = inputs[index]

      nextIndex += 1

      if (!input) continue

      analyses[index] = await analyzeWithContext(input.dependency, input.normalized, options, lookup)
    }
  }

  const workerCount = Math.min(MAX_CONCURRENT_REGISTRY_LOOKUPS, inputs.length)

  await Promise.all(Array.from({ length: workerCount }, worker))

  return analyses
}

export const analyzeDependencies = async (
  dependencies: readonly DependencyEntry[],
  options: AnalyzeManyOptions & {
    osvClient?: OsvClient
    registryClient?: NpmRegistryClient
  } = {}
): Promise<DependencyAnalysis[]> => {
  const registryClient = options.registryClient ?? new NpmRegistryClient({ registryUrl: options.registryUrl })

  // Resolve aliases once so policy, registry and OSV use the same identity even if a catalog changes mid-batch.
  const inputs = dependencies.map(dependency => ({
    dependency,
    normalized: normalizeDependencySpec(dependency, options.catalogSnapshot)
  }))

  const baseAnalyses = await analyzeWithConcurrencyLimit(inputs, {
    ...options,
    registryClient,
    vulnerability: undefined
  })

  if (!options.vulnerabilities || options.allowAdvisories === false) return baseAnalyses

  const osvClient = options.osvClient ?? new OsvClient()

  const queries = inputs.map(({ normalized }, index): OsvQuery | undefined => {
    const analysis = baseAnalyses[index]

    if (!analysis || analysis.privatePackage || analysis.status === 'protocol') return undefined

    // A removed dist-tag invalidates registry resolution but does not invalidate a matching lockfile pin.
    const version = analysis.lockedVersion ?? (analysis.status === 'invalid' ? undefined : analysis.targets.current)

    return version ? { name: normalized.packageName, version } : undefined
  })

  const requests = queries.filter(query => query !== undefined)

  if (!requests.length) return baseAnalyses

  const vulnerabilities = await osvClient.queryMany(requests)

  return baseAnalyses.map((analysis, index) => {
    const query = queries[index]

    return query ? withVulnerability(analysis, vulnerabilities.get(getOsvQueryKey(query))) : analysis
  })
}
