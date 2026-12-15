import { describe, expect, test, vi } from 'vitest'

import {
  analyzeDependencies,
  analyzeDependency,
  createEmptyCatalogSnapshot,
  formatDependencyHint,
  formatDependencyHover,
  NpmRegistryClient,
  OsvClient,
  parsePackageJsonManifest,
  type ProjectLockfile
} from '../src/index.js'
import { createLockfileLookup } from '../src/lockfile.js'
import { normalizeDependencySpec } from '../src/versions.js'

const npmLockfile = (packages: object, importer = '.', lockfileVersion = 3): ProjectLockfile => ({
  importer,
  name: 'package-lock.json',
  text: JSON.stringify({ lockfileVersion, packages })
})

const dependency = (name = 'demo', spec = '^1.0.0') => {
  const [entry] = parsePackageJsonManifest(JSON.stringify({ dependencies: { [name]: spec } })).dependencies

  if (!entry) throw new Error('Expected a manifest entry.')

  return entry
}

const locked = (lockfile: ProjectLockfile, entry = dependency()) => (
  createLockfileLookup(lockfile)?.(entry, normalizeDependencySpec(entry))
)

const registry = () => new NpmRegistryClient({
  fetch: () => Promise.resolve(Response.json({
    'dist-tags': { latest: '1.3.0', next: '2.0.0-beta.2' },
    name: 'untrusted-metadata-name',
    versions: { '1.0.0': {}, '1.2.0': {}, '1.3.0': {}, '2.0.0-beta.1': {}, '2.0.0-beta.2': {} }
  }))
})

describe('direct npm lockfile entries', () => {
  const root = { '': { dependencies: { demo: '^1.0.0' } }, 'node_modules/demo': { version: '1.0.0' } }
  const workspace = { ...root, 'apps/web': { dependencies: { demo: '^1.0.0' } } }

  test('uses the nearest workspace installation and permits hoisting to the root', () => {
    expect(locked(npmLockfile(root, '.', 2))).toBe('1.0.0')
    expect(locked(npmLockfile(workspace, 'apps/web'))).toBe('1.0.0')
    expect(locked(npmLockfile({
      ...workspace,
      'apps/web/node_modules/demo': { version: '1.2.0' }
    }, 'apps/web'))).toBe('1.2.0')
    expect(locked(npmLockfile(root, 'apps/web'))).toBeUndefined()
  })

  test('ignores overrides, aliases for a different package, stale specs, links and shadowed installs', () => {
    for (const entry of [{ link: true, version: '1.2.0' }, { version: '2.0.0' }, { name: 'other', version: '1.0.0' }]) {
      expect(locked(npmLockfile({ ...workspace, 'apps/web/node_modules/demo': entry }, 'apps/web'))).toBeUndefined()
    }

    const [override] = parsePackageJsonManifest('{"overrides":{"demo":"^1.0.0"}}').dependencies

    expect(locked(npmLockfile(root), override)).toBeUndefined()
    expect(locked(npmLockfile(root), dependency('demo', '~1.0.0'))).toBeUndefined()
    expect(locked(npmLockfile({ 'node_modules/demo': { version: '1.0.0' } }))).toBe('1.0.0')
  })

  test('matches npm aliases and restricts the v1 format to root dependencies', () => {
    const alias = dependency('demo', 'npm:@scope/real@^1.0.0')

    expect(locked(npmLockfile({
      '': { dependencies: { demo: alias.spec } },
      'node_modules/demo': { name: '@scope/real', version: '1.2.0' }
    }), alias)).toBe('1.2.0')

    const legacy = {
      ...npmLockfile({}),
      text: JSON.stringify({ dependencies: { demo: { version: 'npm:@scope/real@1.2.0' } }, lockfileVersion: 1 })
    }

    expect(locked(legacy, alias)).toBe('1.2.0')
    expect(locked(legacy)).toBeUndefined()
    expect(locked({ ...legacy, importer: 'web' }, alias)).toBeUndefined()
  })

  test('an unreadable or incomplete lockfile supplies no evidence', () => {
    expect(createLockfileLookup(npmLockfile({}, '.', 42))).toBeUndefined()
    expect(createLockfileLookup({ ...npmLockfile({}), text: '{' })).toBeUndefined()
    expect(createLockfileLookup({ importer: '.', name: 'pnpm-lock.yaml', text: 'lockfileVersion: 6' })).toBeUndefined()
    expect(createLockfileLookup({ importer: '.', name: 'pnpm-lock.yaml', text: 'broken: [' })).toBeUndefined()
  })
})

describe('locked npm dist-tags', () => {
  const npm = npmLockfile({
    '': { dependencies: { demo: 'latest' } },
    'node_modules/demo': { version: '1.0.0' }
  })
  const pnpm: ProjectLockfile = {
    importer: 'apps/web',
    name: 'pnpm-lock.yaml',
    text: `lockfileVersion: '9.0'
importers:
  apps/web:
    dependencies:
      demo:
        specifier: npm:@scope/real@next
        version: '@scope/real@2.0.0-beta.1(react@19.0.0)'
`
  }

  test.each([
    { lockfile: npm, spec: 'latest', name: 'demo', pinned: '1.0.0', current: '1.3.0' },
    { lockfile: pnpm, spec: 'npm:@scope/real@next', name: '@scope/real', pinned: '2.0.0-beta.1', current: '2.0.0-beta.2' }
  ])('checks the actual $spec installation for advisories after the tag moves', async ({
    lockfile, spec, name, pinned, current
  }) => {
    const batches: unknown[] = []
    const osvClient = new OsvClient({
      fetch: (url, init) => {
        if (url.endsWith('/v1/querybatch') && typeof init?.body === 'string') {
          batches.push(JSON.parse(init.body))

          return Promise.resolve(Response.json({ results: [{ vulns: [{ id: 'GHSA-demo' }] }] }))
        }

        return Promise.resolve(Response.json({ database_specific: { severity: 'HIGH' } }))
      }
    })
    const results = await analyzeDependencies([dependency('demo', spec)], {
      lockfile, osvClient, registryClient: registry(), vulnerabilities: true
    })

    expect(batches).toEqual([{ queries: [{ package: { ecosystem: 'npm', name }, version: pinned }] }])
    expect(results[0]).toMatchObject({
      lockedVersion: pinned,
      status: 'vulnerable',
      targets: { current },
      vulnerability: { ids: ['GHSA-demo'], severity: 'high' }
    })
  })

  test('requires matching declarations and package identities for tags', () => {
    const latest = dependency('demo', 'latest')
    const alias = dependency('demo', 'npm:@scope/real@next')
    const legacy = {
      ...npm,
      text: JSON.stringify({ dependencies: { demo: { version: '1.0.0' } }, lockfileVersion: 1 })
    }

    expect(locked(npm, dependency('demo', 'next'))).toBeUndefined()
    expect(locked(npmLockfile({ 'node_modules/demo': { version: '1.0.0' } }), latest)).toBeUndefined()
    expect(locked(legacy, latest)).toBeUndefined()
    expect(locked(pnpm, dependency('demo', 'npm:@scope/real@latest'))).toBeUndefined()
    expect(locked({ ...pnpm, text: pnpm.text.replace('real@2.0.0', 'other@2.0.0') }, alias)).toBeUndefined()
    expect(locked({ ...pnpm, text: pnpm.text.replace('2.0.0-beta.1', 'latest') }, alias)).toBeUndefined()
  })

  test('does not treat protocols, malformed specs or unsatisfied semver ranges as tags', () => {
    for (const spec of ['file:demo', 'workspace:*', 'bad range', 'owner/repo', 'v2', '^2.0.0', '']) {
      expect(locked(npmLockfile({
        '': { dependencies: { demo: spec } },
        'node_modules/demo': { version: '1.0.0' }
      }), dependency('demo', spec))).toBeUndefined()
    }
  })
})

describe('pnpm v9 workspaces', () => {
  const lockfile: ProjectLockfile = {
    importer: 'packages/ui',
    name: 'pnpm-lock.yaml',
    text: `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      demo:
        specifier: ^1.0.0
        version: 1.0.0
  packages/ui:
    dependencies:
      demo:
        specifier: ^1.0.0
        version: 1.2.0(react@19.0.0(typescript@5.8.3))
      alias:
        specifier: 'catalog:web'
        version: '@scope/real@1.0.0(demo@1.2.0)'
      other:
        specifier: ^1.0.0
        version: link:../other
`
  }

  test('selects the exact importer, section, specifier and alias and ignores local links', () => {
    expect(locked(lockfile)).toBe('1.2.0')
    expect(locked({ ...lockfile, importer: '.' })).toBe('1.0.0')
    expect(locked({ ...lockfile, importer: 'unknown' })).toBeUndefined()
    expect(locked(lockfile, dependency('demo', '^1.1.0'))).toBeUndefined()
    expect(locked(lockfile, dependency('other'))).toBeUndefined()
    expect(locked(lockfile, { ...dependency(), section: 'devDependencies' })).toBeUndefined()

    const alias = dependency('alias', 'catalog:web')
    const catalog = createEmptyCatalogSnapshot()
    const lookup = createLockfileLookup(lockfile)

    catalog.named.set('web', new Map([['alias', 'npm:@scope/real@^1.0.0']]))
    expect(lookup?.(alias, normalizeDependencySpec(alias, catalog))).toBe('1.0.0')
    catalog.named.set('web', new Map([['alias', 'npm:@scope/other@^1.0.0']]))
    expect(lookup?.(alias, normalizeDependencySpec(alias, catalog))).toBeUndefined()
    catalog.named.set('web', new Map([['alias', 'npm:@scope/real@latest']]))
    expect(lookup?.(alias, normalizeDependencySpec(alias, catalog))).toBeUndefined()
  })

  test('does not reuse a catalog version after its source declaration changes', () => {
    const text = `${lockfile.text}
catalogs:
  web:
    alias:
      specifier: npm:@scope/real@^1.0.0
      version: 1.0.0
`
    const alias = dependency('alias', 'catalog:web')
    const catalog = createEmptyCatalogSnapshot()
    const lookup = createLockfileLookup({ ...lockfile, text })

    catalog.named.set('web', new Map([['alias', 'npm:@scope/real@^1.0.0']]))
    expect(lookup?.(alias, normalizeDependencySpec(alias, catalog))).toBe('1.0.0')
    catalog.named.set('web', new Map([['alias', 'npm:@scope/real@~1.0.0']]))
    expect(lookup?.(alias, normalizeDependencySpec(alias, catalog))).toBeUndefined()
  })

  test('invalidates cached pnpm versions on file edits and importer changes', () => {
    const edited = { ...lockfile, text: lockfile.text.replace('1.2.0(react', '1.2.2(react') }

    expect(locked(lockfile)).toBe('1.2.0')
    expect(locked(lockfile)).toBe('1.2.0')
    expect(locked(edited)).toBe('1.2.2')
    expect(locked({ ...edited, importer: '.' })).toBe('1.0.0')
    expect(locked({ ...edited, text: edited.text.replace('1.2.2(react', '1.2.2(peer') + 'broken: [' })).toBeUndefined()
  })

  test('parses once per batch and sends the normalized name and locked version to OSV', async () => {
    const osvClient = new OsvClient()
    const query = vi.spyOn(osvClient, 'queryMany').mockResolvedValue(new Map([
      ['@scope/real@1.0.0', { aliases: [], ids: ['GHSA-demo'], severity: 'high', source: 'osv' }]
    ]))
    const catalogSnapshot = createEmptyCatalogSnapshot()
    const getText = vi.fn(() => lockfile.text)

    catalogSnapshot.named.set('web', new Map([['alias', 'npm:@scope/real@^1.0.0']]))

    const results = await analyzeDependencies([dependency(), dependency('alias', 'catalog:web')], {
      catalogSnapshot,
      lockfile: { ...lockfile,
        get text() {
          return getText()
        } },
      osvClient,
      registryClient: registry(),
      vulnerabilities: true
    })

    expect(getText).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledWith([
      { name: 'demo', version: '1.2.0' },
      { name: '@scope/real', version: '1.0.0' }
    ])
    expect(results[0]?.targets.current).toBe('1.3.0')
    expect(results[1]?.status).toBe('vulnerable')
    expect(results.map(formatDependencyHint)).toEqual(['↑ 1.2.0 → 1.3.0', '⚠ high risk · 1.0.0'])
  })

  test('shows the lock and the highest compatible match separately even when the range accepts latest', async () => {
    const result = await analyzeDependency(dependency(), { lockfile, registryClient: registry() })
    const hover = formatDependencyHover(result, 'VS Code')

    expect(hover).toContain('Lockfile update available')
    expect(hover).toContain('Locked `1.2.0` · Resolves `1.3.0`')
  })
})

test('enforces the strictest lookup policy on aliases before all network requests', async () => {
  const registryClient = registry()
  const requests = vi.spyOn(registryClient, 'getPackage')
  const osvClient = new OsvClient()
  const queries = vi.spyOn(osvClient, 'queryMany')
  const results = await analyzeDependencies([
    dependency('hidden', 'npm:private@^1.0.0'),
    dependency('public', 'npm:hidden@^1.0.0'),
    dependency('private', 'npm:allowed@^1.0.0')
  ], {
    lookupPolicy: name => {
      if (name === 'hidden') return 'skip'

      return name === 'private' ? 'private' : 'allow'
    },
    osvClient,
    registryClient,
    vulnerabilities: true
  })

  expect(requests).toHaveBeenCalledExactlyOnceWith('allowed')
  expect(queries).not.toHaveBeenCalled()
  expect(results.every(item => item.privatePackage && !item.packageUrl)).toBe(true)
  expect(results[0]).toMatchObject({
    message: 'Private package. Registry and advisory lookups skipped.',
    status: 'protocol',
    targets: {}
  })
  expect(results[2]?.targets.current).toBe('1.3.0')

  for (const result of results) {
    const hover = formatDependencyHover(result, 'Zed')

    expect(hover).not.toMatch(/https|Agent brief/u)
    expect(hover).toContain('Private package')
  }
})
