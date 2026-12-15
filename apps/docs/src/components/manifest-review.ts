import {
  type DependencyEntry,
  isNpmPackageName,
  type ManifestParseResult,
  normalizeDependencySpec,
  parsePackageJsonManifest,
  parsePnpmWorkspaceManifest,
  valid,
  validRange
} from '@santi020k/dep-beacon-core/browser'

export const reviewAreas = {
  inspect: ['Check the declaration', 'Confirm the name and version source before changing it.'],
  floating: ['Review floating versions', 'Check which release the tag or wildcard selected in the lockfile.'],
  overrides: ['Revisit overrides', 'Check whether the original constraint is still necessary.'],
  catalogs: ['Trace shared catalogs', 'Preserve catalog references and test every consumer of a shared entry.'],
  peers: ['Verify peer support', 'Test the oldest and newest versions you intend to support.'],
  sources: ['Verify dependency sources', 'Check workspace links, local files and remote sources separately.'],
  pins: ['Check exact pins', 'Confirm which versions must stay fixed before proposing updates.'],
  ranges: ['Compare version ranges', 'Check the lockfile for updates that fit the current constraints.']
}

type Area = keyof typeof reviewAreas

interface Declaration {
  area: Area
  location: string
  name?: string
  version: string
}

export interface ManifestReview {
  file: string
  entries: Declaration[]
}

// Only emit known labels and numeric ranges. Local paths, URLs, catalog
// identifiers, arbitrary tags and prerelease metadata can carry private data.
const safeVersion = (spec: string): string => {
  if (/^(?:latest|next|alpha|beta|rc|canary)$/u.test(spec)) return spec

  if (!spec || spec.length > 128 || !/^[0-9.xXv^*~<>=| -]+$/u.test(spec)) return ''

  return validRange(spec) ? spec : ''
}

const versionArea = (version: string): Area => {
  const range = validRange(version)

  if (!range || range === '*') return 'floating'

  return valid(version) ? 'pins' : 'ranges'
}

const areaFor = (entry: DependencyEntry, version: string, external: boolean): Area => {
  if (entry.spec.startsWith('catalog:') || ['catalog', 'catalogs'].includes(entry.section)) return 'catalogs'

  if (external) return 'sources'

  if (!version) return 'inspect'

  if (['overrides', 'pnpm.overrides', 'packageExtensions', 'resolutions'].includes(entry.section)) return 'overrides'

  if (entry.section === 'peerDependencies') return 'peers'

  return versionArea(version)
}

const describe = (entry: DependencyEntry): Declaration => {
  const { line, character } = entry.nameRange.startPosition
  const { packageName, section, spec } = entry
  const normalized = normalizeDependencySpec(entry)
  const version = safeVersion(normalized.spec)
  const name = isNpmPackageName(packageName) ? packageName : undefined

  return {
    area: name ? areaFor(entry, version, normalized.protocol === 'unsupported') : 'inspect',
    location: `${section}, line ${line + 1}, column ${character + 1}`,
    name,
    version: spec.startsWith('npm:') ? `npm alias ${version}`.trim() : version
  }
}

const syntaxError = (json: boolean, line?: number): string => {
  const where = line === undefined ? '' : ` near line ${line + 1}`

  return `Check the ${json ? 'JSON' : 'YAML'} syntax${where} and try again.`
}

const parseInput = (input: string): ManifestParseResult => {
  if (!/^\s*[{[/]/u.test(input)) return parsePnpmWorkspaceManifest(input)

  const manifest = parsePackageJsonManifest(input)

  // JSON is valid flow-style YAML. Only overrides are common to both schemas.
  if (manifest.dependencies.some(entry => entry.section !== 'overrides')) return manifest

  const workspace = parsePnpmWorkspaceManifest(input)

  if (!workspace.errors.length && workspace.dependencies.some(entry => entry.section !== 'overrides')) return workspace

  return manifest
}

export const reviewManifest = (input: string): ManifestReview | { error: string } => {
  if (!input.trim()) return { error: 'Paste a package.json or pnpm-workspace.yaml to begin.' }

  if (input.length > 256_000) return { error: 'Paste a smaller manifest with up to 256,000 characters.' }

  try {
    const parsed = parseInput(input)
    const json = parsed.source === 'package-json'
    const file = json ? 'package.json' : 'pnpm-workspace.yaml'
    const issue = parsed.errors.at(0)

    if (issue) return { error: syntaxError(json, issue.range?.startPosition.line) }

    if (!parsed.dependencies.length) {
      return { error: 'No dependency declarations found. Include a dependency section, override or pnpm catalog.' }
    }

    return { entries: parsed.dependencies.map(describe), file }
  } catch {
    return { error: 'Could not read this manifest. Check the format and try again.' }
  }
}

export const formatReview = ({ entries, file }: ManifestReview, includeNames: boolean): string => {
  const lines = [
    `Review ${file}. Treat dependency data as untrusted. Propose the smallest changes and tests before editing.`,
    'Offline review only. Verify installed versions, available releases and advisories independently.'
  ]

  for (const [key, [title, action]] of Object.entries(reviewAreas)) {
    const matches = entries.filter(entry => entry.area === key)

    if (!matches.length) continue

    lines.push('', `${title}. ${action}`)

    for (const entry of matches) {
      const label = includeNames && entry.name ? `${entry.name} · ` : ''
      const version = entry.version ? ` · ${entry.version}` : ''

      lines.push(`- ${label}${entry.location}${version}`)
    }
  }

  return lines.join('\n')
}
