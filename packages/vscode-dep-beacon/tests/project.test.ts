import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'

import { collectCatalogSnapshot, type DependencyAnalysis, parseManifest } from '@santi020k/dep-beacon-core'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Uri } from 'vscode'

import { getDepBeaconConfig } from '../src/config.js'
import { isSupportedDocument, nearestCatalog, ReviewHistory, visibleManifests, workspaceRoot } from '../src/project.js'

const host = vi.hoisted(() => ({
  folder: vi.fn(),
  getConfiguration: vi.fn(),
  inspect: vi.fn(),
  isTrusted: true
}))

vi.mock('vscode', () => ({
  Uri: {
    file: (path: string) => ({ authority: '', fsPath: path, scheme: 'file', toString: () => path }),
    parse: (uri: string) => ({ authority: 'host', scheme: uri.split(':')[0], toString: () => uri })
  },
  workspace: {
    getConfiguration: host.getConfiguration,
    getWorkspaceFolder: host.folder,
    get isTrusted() {
      return host.isTrusted
    }
  }
}))

const document = (fileName: string) => ({ fileName, uri: Uri.file(fileName) })
const sample = (lockedVersion: string): DependencyAnalysis => {
  const [dependency] = parseManifest('package.json', '{"dependencies":{"demo":"^1.0.0"}}').dependencies

  if (!dependency) throw new Error('Expected a sample dependency.')

  return {
    dependency,
    displaySpec: dependency.spec,
    exists: true,
    isLatestSatisfied: true,
    lockedVersion,
    message: '',
    packageUrl: '',
    registry: { distTags: {}, name: 'demo', versions: ['1.0.0', '1.0.1'] },
    status: 'up-to-date',
    targets: { current: '1.0.1' }
  }
}

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dep-beacon-vscode-'))
  host.isTrusted = true
  host.folder.mockReturnValue({ uri: Uri.file(root) })
  host.getConfiguration.mockReturnValue({ get: (_key: string, fallback: unknown) => fallback, inspect: host.inspect })
  vi.stubEnv('DEP_BEACON_REGISTRY_URL', '')
})

afterEach(() => {
  rmSync(root, { force: true, recursive: true })
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('workspace boundaries', () => {
  test('reschedules hidden manifests once after invalidation without depending on CodeLens', () => {
    const file = document(join(root, 'package.json'))
    const key = file.uri.toString()
    const cached = new Map([[key, true]])
    const pending = new Map<string, boolean>()
    const editors = [{ document: file }, { document: file }, { document: document(join(root, 'README.md')) }]

    expect(visibleManifests(editors, cached, pending)).toEqual([])
    cached.clear()
    expect(visibleManifests([], cached, pending)).toEqual([])
    expect(visibleManifests(editors, cached, pending)).toEqual([file])
    pending.set(key, true)
    expect(visibleManifests(editors, cached, pending)).toEqual([])
  })

  test('only successful copies replace the previous baseline and delayed writes preserve newer reviews', async () => {
    const history = new ReviewHistory()
    const file = document(join(root, 'package.json'))
    const snapshot = { analyses: [sample('1.0.1')], catalogSnapshot: collectCatalogSnapshot([]) }

    history.remember(file, [sample('1.0.0')])
    await history.rememberCopy(file, snapshot, Promise.resolve(false))
    expect(history.verification(file, snapshot.analyses, () => 'allow')).toContain('locked 1.0.0 → 1.0.1')
    await history.rememberCopy(file, snapshot, Promise.resolve(true))
    expect(history.get(file)?.[0]?.analysis.lockedVersion).toBe('1.0.1')

    const pending = history.rememberCopy(file, snapshot, Promise.resolve(true))

    history.remember(file, [sample('1.0.2')])
    await pending
    expect(history.get(file)?.[0]?.analysis.lockedVersion).toBe('1.0.2')
  })

  test.each([
    { firstFinishesLast: false, secondSucceeds: true },
    { firstFinishesLast: true, secondSucceeds: true },
    { firstFinishesLast: true, secondSucceeds: false }
  ])('keeps the newest successful overlapping copy %o', async ({ firstFinishesLast, secondSucceeds }) => {
    const history = new ReviewHistory()
    const file = document(join(root, 'package.json'))
    const snapshot = (version: string) => ({ analyses: [sample(version)], catalogSnapshot: collectCatalogSnapshot([]) })
    const first = firstFinishesLast ? setImmediate(true) : Promise.resolve(true)
    const second = firstFinishesLast ? Promise.resolve(secondSucceeds) : setImmediate(secondSucceeds)

    await Promise.all([
      history.rememberCopy(file, snapshot('1.0.1'), first),
      history.rememberCopy(file, snapshot('1.0.2'), second)
    ])

    expect(history.get(file)?.[0]?.analysis.lockedVersion).toBe(secondSucceeds ? '1.0.2' : '1.0.1')
  })

  test('a pending first copy cannot restore a cleared review or move to a new workspace', async () => {
    const history = new ReviewHistory()
    const file = document(join(root, 'package.json'))
    const snapshot = { analyses: [sample('1.0.1')], catalogSnapshot: collectCatalogSnapshot([]) }
    const pending = history.rememberCopy(file, snapshot, Promise.resolve(true))

    history.clear()
    await pending
    expect(history.get(file)).toBeUndefined()

    const moved = history.rememberCopy(file, snapshot, Promise.resolve(true))

    host.folder.mockReturnValue({ uri: Uri.file(dirname(root)) })
    await moved
    expect(history.get(file)).toBeUndefined()
    host.folder.mockReturnValue({ uri: Uri.file(root) })
    expect(history.get(file)).toBeUndefined()
  })

  test('checks current exclusions for removed names and former catalog aliases', () => {
    const history = new ReviewHistory()
    const file = document(join(root, 'package.json'))
    const item = sample('1.0.0')

    item.dependency.spec = 'catalog:'

    expect(history.verification(file, [], () => 'allow')).toBeUndefined()

    history.remember(file, [item], { default: new Map([['demo', 'npm:@org/private@^1']]), named: new Map() })

    expect(history.verification(file, [], name => name === '@org/private' ? 'private' : 'allow')).not.toContain('demo')
    expect(history.verification(file, [], name => name === 'demo' ? 'skip' : 'allow')).not.toContain('demo')
    expect(history.verification(file, [], () => 'allow')).toContain('Removed demo')
  })

  test('finds only the nearest catalog in the current root, including either pnpm filename', () => {
    const folder = join(root, 'apps')
    const project = join(folder, 'web')
    const file = document(join(project, 'package.json'))
    const parent = join(root, 'pnpm-workspace.yaml')
    const inner = join(folder, 'pnpm-workspace.yml')

    mkdirSync(project, { recursive: true })
    writeFileSync(parent, 'catalog: {}')

    expect(nearestCatalog(file)).toBe(parent)

    writeFileSync(inner, 'catalog: {}')

    expect(nearestCatalog(file)).toBe(inner)

    host.folder.mockReturnValue({ uri: Uri.file(project) })

    expect(nearestCatalog(file)).toBeUndefined()

    host.folder.mockReturnValue(undefined)

    expect(workspaceRoot(file)).toBe(project)
    expect(nearestCatalog(file)).toBeUndefined()
  })

  test('does not follow a catalog symlink or fall back to a different project', () => {
    const folder = join(root, 'apps')
    const parent = join(root, 'pnpm-workspace.yaml')

    mkdirSync(folder)
    writeFileSync(parent, 'catalog: {}')
    symlinkSync(parent, join(folder, 'pnpm-workspace.yaml'))

    expect(nearestCatalog(document(join(folder, 'package.json')))).toBeUndefined()
  })

  test('only supports local manifest documents', () => {
    const file = document(join(root, 'package.json'))

    expect(isSupportedDocument(file)).toBe(true)
    expect(isSupportedDocument(document(join(root, 'package-lock.json')))).toBe(false)
    expect(isSupportedDocument({ ...file, uri: Uri.parse('file://host/package.json') })).toBe(false)
    expect(isSupportedDocument({ ...file, uri: Uri.parse('vscode-remote://host/package.json') })).toBe(false)
    expect(isSupportedDocument(document('//host/project/package.json'))).toBe(false)
  })

  test('retains only the explicit baseline for each manifest and workspace, including before removals', () => {
    const reviews = new ReviewHistory()
    const file = document(join(root, 'apps', 'package.json'))

    reviews.remember(file, [sample('1.0.0')])
    const before = reviews.get(file)

    expect(before?.[0]?.analysis.registry).toBeUndefined()
    expect(reviews.get(document(join(root, 'package.json')))).toBeUndefined()
    expect(reviews.verification(file, [sample('1.0.1')], () => 'allow')).toContain('locked 1.0.0 → 1.0.1')
    expect(reviews.verification(file, [], () => 'allow')).toContain('Removed demo')
    expect(reviews.get(file)).toBe(before)

    host.folder.mockReturnValue({ uri: Uri.file(join(root, 'apps')) })

    expect(reviews.get(file)).toBeUndefined()

    reviews.remember(file, [sample('1.0.1')])
    reviews.clear()

    expect(reviews.get(file)).toBeUndefined()
  })
})

describe('registry settings', () => {
  test('merges private exclusions across scopes and respects user network restrictions', () => {
    const file = document(join(root, 'package.json'))
    const settings = new Map<string, object>([
      ['registryUrl', { globalValue: 'https://registry.example.org', workspaceValue: 'https://registry.npmjs.org' }],
      ['privatePackages', { globalValue: [' @org '], workspaceValue: ['local'], workspaceFolderValue: ['@org', '', 42] }],
      ['checkVulnerabilities', { globalValue: false, workspaceValue: true }]
    ])

    host.inspect.mockImplementation((key: string) => settings.get(key))

    expect(getDepBeaconConfig(file.uri)).toMatchObject({
      checkVulnerabilities: false,
      privatePackages: ['@org', 'local'],
      registryUrl: 'https://registry.example.org',
      skipLookups: false
    })
    expect(host.getConfiguration).toHaveBeenCalledWith('depBeacon', file.uri)
  })

  test('requires workspace trust to use a workspace registry and respects a private environment default', () => {
    host.inspect.mockImplementation((key: string) => (
      key === 'registryUrl' ? { workspaceFolderValue: 'https://workspace.example.org' } : undefined
    ))

    expect(getDepBeaconConfig()).toMatchObject({ registryUrl: 'https://workspace.example.org', skipLookups: false })

    host.isTrusted = false

    expect(getDepBeaconConfig().skipLookups).toBe(true)

    vi.stubEnv('DEP_BEACON_REGISTRY_URL', 'https://user.example.org')

    expect(getDepBeaconConfig()).toMatchObject({ registryUrl: 'https://user.example.org', skipLookups: false })
  })
})
