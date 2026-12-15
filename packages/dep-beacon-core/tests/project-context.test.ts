import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createLockfileLookup } from '../src/lockfile.js'
import { projectContext } from '../src/project-context.js'

let root: string
let home: string
let workspace: string
let project: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'beacon-policy-'))
  home = join(root, 'home')
  workspace = join(root, 'project')
  project = join(workspace, 'apps', 'web')
  mkdirSync(project, { recursive: true })
  mkdirSync(home)

  vi.stubEnv('npm_config_userconfig', join(home, '.npmrc'))
  vi.stubEnv('npm_config_registry', undefined)
  vi.stubEnv('NPM_CONFIG_REGISTRY', undefined)
  vi.stubEnv('DEP_BEACON_PRIVATE_PACKAGES', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { force: true, recursive: true })
})

const context = (registryUrl?: string) => projectContext({
  manifestPath: join(project, 'package.json'),
  registryUrl,
  workspaceRoot: workspace
})

describe('registry policy', () => {
  test('strips inline comments without treating quoted or escaped delimiters as comments', () => {
    writeFileSync(join(project, '.npmrc'), [
      'registry = https://registry.npmjs.org/ # public',
      '@team:registry = "https://registry.npmjs.org/" ; default',
      '@more:registry = \'https://registry.npmjs.org/\' # public',
      '@another:registry=https://registry.npmjs.org/;public',
      '@escaped:registry=https://registry.npmjs.org/\\;private ; comment',
      '@quoted:registry="https://registry.npmjs.org/#private"',
      '@credential:registry="https://name:secret@registry.npmjs.org/" # public',
      '@malformed:registry="https://registry.npmjs.org/ # missing quote'
    ].join('\n'))

    const { lookupPolicy } = context()

    for (const name of ['demo', '@team/demo', '@more/demo', '@another/demo']) expect(lookupPolicy(name)).toBe('allow')

    for (const name of ['@escaped/demo', '@quoted/demo', '@credential/demo', '@malformed/demo']) {
      expect(lookupPolicy(name)).toBe('skip')
    }
  })

  test.each(['registry.yarnpkg.com', 'registry.npmjs.com'])('allows a matching public %s without enabling OSV', host => {
    const url = `https://${host}`

    writeFileSync(join(project, '.npmrc'), `registry=${url}/ # public mirror\n@team:registry=https://internal.example.org/`)

    const { allowAdvisories, lookupPolicy } = context(url)

    expect(lookupPolicy('demo')).toBe('allow')
    expect(lookupPolicy('@team/secret')).toBe('skip')
    expect(allowAdvisories).toBe(false)
    expect(context('https://other.example.org').lookupPolicy('demo')).toBe('skip')
  })

  test('applies user and ancestor restrictions cumulatively and ignores tokens and comments', () => {
    writeFileSync(join(home, '.npmrc'), '@team:registry=https://internal.example.org/')
    writeFileSync(join(workspace, '.npmrc'), [
      'registry = https://registry.npmjs.org/',
      '# registry=https://other.example.org',
      '@team:registry=https://registry.npmjs.org/',
      '//internal.example.org/:_authToken=secret',
      '@other:registry = "${PRIVATE_REGISTRY}"',
      '; @public:registry=skipped'
    ].join('\n'))
    writeFileSync(join(project, '.npmrc'), '@APP:registry=https://app.example.org/')

    const { lookupPolicy, allowAdvisories } = context()

    expect(lookupPolicy('@team/component')).toBe('skip')
    expect(lookupPolicy('@APP/module')).toBe('skip')
    expect(lookupPolicy('@other/module')).toBe('skip')
    expect(lookupPolicy('@public/component')).toBe('allow')
    expect(lookupPolicy('demo')).toBe('allow')
    expect(allowAdvisories).toBe(true)
  })

  test('requires the explicit matching registry even when a private default is present', () => {
    writeFileSync(join(workspace, '.npmrc'), 'registry=https://internal.example.org/npm/')

    expect(context().lookupPolicy('demo')).toBe('skip')
    expect(context('https://internal.example.org/other').lookupPolicy('demo')).toBe('skip')
    expect(context('https://internal.example.org/npm').lookupPolicy('demo')).toBe('private')
    expect(context('https://internal.example.org/npm').allowAdvisories).toBe(false)
    expect(context('https://user:token@internal.example.org/npm').lookupPolicy('demo')).toBe('skip')
  })

  test('a custom ambient registry or an unsafe registry value cannot route traffic', () => {
    vi.stubEnv('NPM_CONFIG_REGISTRY', 'https://mirror.example.org/')

    expect(context().lookupPolicy('demo')).toBe('skip')
    vi.stubEnv('NPM_CONFIG_REGISTRY', 'https://registry.npmjs.org')
    writeFileSync(join(project, '.npmrc'), 'registry=invalid')

    expect(context().lookupPolicy('demo')).toBe('skip')
  })

  test('combines explicit names, wildcard scopes, and environment scopes', () => {
    vi.stubEnv('DEP_BEACON_PRIVATE_PACKAGES', '@one, repo-local')

    const { lookupPolicy } = projectContext({
      manifestPath: join(project, 'package.json'),
      privatePackages: ['@two/*', 'internal', '@group/one']
    })

    for (const name of ['@one/package', '@two/package', 'repo-local', 'internal', '@group/one']) {
      expect(lookupPolicy(name)).toBe('skip')
    }

    expect(lookupPolicy('@group/two')).toBe('allow')
    expect(lookupPolicy('@ones/package')).toBe('allow')
  })

  test('respects pnpm workspace registry restrictions without resolving secrets', () => {
    writeFileSync(join(workspace, 'pnpm-workspace.yaml'), [
      'registries:', '  default: https://registry.npmjs.org/', '  "@inside": https://company.example.org/'
    ].join('\n'))

    expect(context().lookupPolicy('outside')).toBe('allow')
    expect(context().lookupPolicy('@inside/tool')).toBe('skip')
    writeFileSync(join(workspace, 'pnpm-workspace.yaml'), 'registry: https://other.example.org/')

    expect(context().lookupPolicy('outside')).toBe('skip')
  })

  test('never follows configuration links or assumes unreadable policy is public', () => {
    const file = join(project, '.npmrc')

    writeFileSync(join(root, '.npmrc'), 'registry=https://registry.npmjs.org/')
    symlinkSync(join(root, '.npmrc'), file, 'file')
    expect(context().lookupPolicy('demo')).toBe('skip')
    rmSync(file)
    mkdirSync(file)
    expect(context().lookupPolicy('demo')).toBe('skip')
  })
})

describe('project lockfile discovery', () => {
  test('prefers shrinkwrap and never falls back to package-lock on bad or unreadable shrinkwrap', () => {
    const shrinkwrap = join(workspace, 'npm-shrinkwrap.json')
    const text = '{"lockfileVersion":3,"packages":{}}'

    writeFileSync(join(workspace, 'package-lock.json'), '{"lockfileVersion":1}')
    writeFileSync(shrinkwrap, text)
    expect(context().lockfile).toEqual({ importer: 'apps/web', name: 'npm-shrinkwrap.json', text })

    writeFileSync(shrinkwrap, '{')
    expect(createLockfileLookup(context().lockfile)).toBeUndefined()
    rmSync(shrinkwrap)
    symlinkSync(join(workspace, 'package-lock.json'), shrinkwrap, 'file')
    expect(context().lockfile).toBeUndefined()
  })

  test('finds the nearest importer, declining ambiguous formats and files above the root', () => {
    writeFileSync(join(root, 'package-lock.json'), 'above')
    expect(context().lockfile).toBeUndefined()
    writeFileSync(join(workspace, 'pnpm-lock.yaml'), 'workspace')
    expect(context().lockfile).toEqual({ importer: 'apps/web', name: 'pnpm-lock.yaml', text: 'workspace' })
    writeFileSync(join(project, 'package-lock.json'), 'local')
    expect(context().lockfile).toEqual({ importer: '.', name: 'package-lock.json', text: 'local' })
    writeFileSync(join(project, 'pnpm-lock.yaml'), 'ambiguous')
    expect(context().lockfile).toBeUndefined()
  })

  test('excludes linked files, workspace-wide catalogs and outside paths', () => {
    writeFileSync(join(root, 'package-lock.json'), 'outside')
    symlinkSync(join(root, 'package-lock.json'), join(project, 'package-lock.json'), 'file')

    expect(context().lockfile).toBeUndefined()
    writeFileSync(join(workspace, 'pnpm-lock.yaml'), 'workspace')
    expect(projectContext({ manifestPath: join(workspace, 'pnpm-workspace.yaml') }).lockfile).toBeUndefined()

    const outside = projectContext({ manifestPath: join(home, 'package.json'), workspaceRoot: workspace })

    expect(outside.lockfile).toBeUndefined()
    expect(outside.lookupPolicy('demo')).toBe('skip')
  })
})
