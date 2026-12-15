import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

import { isMap, isScalar, parseDocument } from 'yaml'

import type { ProjectLockfile } from './types.js'

export interface ProjectContextOptions {
  manifestPath: string
  privatePackages?: readonly string[]
  registryUrl?: string
  workspaceRoot?: string
}

type LookupPolicy = (name: string) => 'allow' | 'private' | 'skip'

interface ProjectContext {
  allowAdvisories: boolean
  lockfile?: ProjectLockfile
  lookupPolicy: LookupPolicy
}

const PUBLIC_REGISTRY = 'https://registry.npmjs.org'
const MAX_CONFIG_BYTES = 1024 * 1024
const MAX_LOCK_BYTES = 32 * 1024 * 1024

// undefined means absent, null means unsafe or unreadable. Never follow a config
// or lockfile link, or treat a broken policy file as permission to use public npm.
const readLocal = (path: string, limit: number): string | null | undefined => {
  try {
    const expected = lstatSync(path, { throwIfNoEntry: false })

    if (!expected) return undefined

    if (!expected.isFile() || expected.size > limit || realpathSync(path) !== path) return null

    const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)

    try {
      const opened = fstatSync(file)

      if (opened.dev !== expected.dev || opened.ino !== expected.ino ||
        opened.size > limit || realpathSync(path) !== path) return null

      return readFileSync(file, 'utf8')
    } finally {
      closeSync(file)
    }
  } catch {
    return null
  }
}

const trimSlashes = (url: string): string => {
  let end = url.length

  while (end > 0 && url[end - 1] === '/') end -= 1

  return url.slice(0, end)
}

const endpoint = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.includes('${') || !URL.canParse(value)) return undefined

  const url = new URL(value)

  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined

  return trimSlashes(url.href)
}

const isPublic = (url: string): boolean => {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/u, '')

  return ['registry.npmjs.org', 'registry.npmjs.com', 'registry.yarnpkg.com'].includes(host)
}

type AddRegistry = (scope: string, value: unknown) => void

const npmRegistry = (raw: string): unknown => {
  const value = raw.trim()

  // INI comments end unquoted values. Keep quoted and escaped delimiters
  // inside the URL so a fragment or credentials still fail endpoint validation.
  if (value.startsWith('"') || value.startsWith('\'')) {
    const quoted = /^("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:[#;].*)?$/u.exec(value)?.[1]

    if (!quoted) return undefined

    return quoted.startsWith('"') ? JSON.parse(quoted) : quoted.slice(1, -1)
  }

  return value.replace(/\\([\\;#])|[;#].*$/gu, '$1').trim()
}

const collectNpm = (text: string, add: AddRegistry): void => {
  for (const line of text.split(/[\r\n]/u)) {
    // Only the default registry and @scope:registry can affect requests.
    const match = /^\s*["']?(?:(@[^:=\s]+)\s*:\s*)?registry["']?\s*=\s*(.*)$/iu.exec(line)

    if (match) add(match[1] ?? '*', npmRegistry(match[2] ?? ''))
  }
}

const registryScope = (key: unknown): string => (
  isScalar(key) && typeof key.value === 'string' && key.value.startsWith('@') ? key.value : '*'
)

const collectPnpm = (text: string, add: AddRegistry): void => {
  if (!text.includes('registry') && !text.includes('registries')) return

  const yaml = parseDocument(text, { logLevel: 'silent' })

  if (yaml.errors.length) {
    add('*', undefined)

    return
  }

  if (yaml.has('registry')) add('*', yaml.get('registry'))

  const registries = yaml.get('registries')

  if (registries === undefined) return

  if (!isMap(registries)) {
    add('*', undefined)

    return
  }

  for (const { key, value } of registries.items) {
    const scope = registryScope(key)

    add(scope, isScalar(value) ? value.value : undefined)
  }
}

const npmLockfile = (directory: string) => {
  const shrinkwrap = readLocal(join(directory, 'npm-shrinkwrap.json'), MAX_LOCK_BYTES)

  if (shrinkwrap !== undefined) return { name: 'npm-shrinkwrap.json', text: shrinkwrap } as const

  return { name: 'package-lock.json', text: readLocal(join(directory, 'package-lock.json'), MAX_LOCK_BYTES) } as const
}

const findLockfile = (directories: readonly string[], project: string): ProjectLockfile | undefined => {
  for (const directory of directories) {
    const { name, text: npm } = npmLockfile(directory)
    const pnpm = readLocal(join(directory, 'pnpm-lock.yaml'), MAX_LOCK_BYTES)

    if (npm === undefined && pnpm === undefined) continue

    const importer = relative(directory, project).split(sep).join('/') || '.'

    if (typeof npm === 'string' && pnpm === undefined) return { importer, name, text: npm }

    if (typeof pnpm === 'string' && npm === undefined) return { importer, name: 'pnpm-lock.yaml', text: pnpm }

    // Never guess when both formats are present or a file cannot be read.
    return undefined
  }

  return undefined
}

const ancestorDirectories = (path: string, root: string): string[] => {
  const local = relative(root, path)

  if (isAbsolute(local) || local.split(sep)[0] === '..') return []

  const directories = [path]
  let directory = path

  while (directory !== root && dirname(directory) !== directory) {
    directory = dirname(directory)

    directories.push(directory)
  }

  return directories
}

const npmConfigs = (directories: readonly string[]): Set<string> => {
  const personal = process.env.npm_config_userconfig ?? process.env.NPM_CONFIG_USERCONFIG ?? join(homedir(), '.npmrc')
  const configs = new Set(directories.map(directory => join(directory, '.npmrc')))

  if (personal && personal !== '/dev/null' && lstatSync(personal, { throwIfNoEntry: false })) {
    configs.add(join(realpathSync(dirname(personal)), basename(personal)))
  }

  return configs
}

const readPolicy = (directories: readonly string[], add: AddRegistry): boolean => {
  const fromEnvironment = process.env.npm_config_registry ?? process.env.NPM_CONFIG_REGISTRY

  if (fromEnvironment) add('*', fromEnvironment)

  for (const path of npmConfigs(directories)) {
    const file = readLocal(path, MAX_CONFIG_BYTES)

    if (file === null) return false

    if (file) collectNpm(file, add)
  }

  for (const directory of directories) {
    for (const name of ['pnpm-workspace.yaml', 'pnpm-workspace.yml']) {
      const file = readLocal(join(directory, name), MAX_CONFIG_BYTES)

      if (file === null) return false

      if (file) collectPnpm(file, add)
    }
  }

  return true
}

const policyFor = (directories: readonly string[], registry: string, privateNames: readonly string[]): LookupPolicy => {
  const exclusions = new Set(privateNames.map(name => name.trim().toLowerCase().replace(/\/\*$/u, '')))
  const restrictions = new Map<string, 'private' | 'skip'>()

  const ready = readPolicy(directories, (scope, value) => {
    const target = endpoint(value)
    const key = scope.toLowerCase()

    if (target === PUBLIC_REGISTRY || restrictions.get(key) === 'skip') return

    if (target === registry && isPublic(registry)) return

    restrictions.set(key, target === registry ? 'private' : 'skip')
  })

  if (!ready) return () => 'skip'

  return name => {
    const key = name.toLowerCase()
    const scope = key.startsWith('@') ? key.split('/')[0] ?? '' : ''

    if (exclusions.has('*') || exclusions.has(key) || (scope && exclusions.has(scope))) return 'skip'

    const rules = [restrictions.get('*'), restrictions.get(scope)]

    if (rules.includes('skip')) return 'skip'

    return rules.includes('private') ? 'private' : 'allow'
  }
}

const privatePackages = (names: readonly string[] = []): string[] => [
  ...names, ...(process.env.DEP_BEACON_PRIVATE_PACKAGES?.split(',') ?? [])
]

const blocked = (): ProjectContext => ({ allowAdvisories: false, lookupPolicy: () => 'skip' })

/** Discover lookup restrictions without using repository files as network destinations. */
export const projectContext = (options: ProjectContextOptions): ProjectContext => {
  const registry = endpoint(options.registryUrl ?? PUBLIC_REGISTRY)

  if (!registry) return blocked()

  try {
    // A linked manifest can belong to a different private registry scope.
    const file = lstatSync(options.manifestPath, { throwIfNoEntry: false })

    if (file?.isSymbolicLink()) return blocked()

    const project = realpathSync(dirname(options.manifestPath))
    const directories = ancestorDirectories(project, realpathSync(options.workspaceRoot ?? project))

    if (!directories.length) return blocked()

    return {
      allowAdvisories: registry === PUBLIC_REGISTRY,
      lockfile: basename(options.manifestPath) === 'package.json' ? findLockfile(directories, project) : undefined,
      lookupPolicy: policyFor(directories, registry, privatePackages(options.privatePackages))
    }
  } catch {
    return blocked()
  }
}
