import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { BriefError, createBrief, createWorkspaceReviewer } from '../src/brief.js'

let root: string
const request = vi.fn<typeof fetch>()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dep-beacon-brief-'))

  vi.stubEnv('npm_config_userconfig', join(root, 'test-user.npmrc'))
  vi.stubEnv('npm_config_registry', undefined)
  vi.stubEnv('NPM_CONFIG_REGISTRY', undefined)
  vi.stubEnv('DEP_BEACON_PRIVATE_PACKAGES', undefined)
  vi.stubGlobal('fetch', request)

  request.mockReset().mockImplementation(() => Promise.resolve(Response.json({
    'dist-tags': { latest: '2.0.0' },
    name: 'demo',
    versions: { '1.0.0': {}, '2.0.0': {} }
  })))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(root, { force: true, recursive: true })
})

describe('terminal briefs', () => {
  test('reads the saved manifest and asks npm and OSV for names and resolved versions only', async () => {
    const manifest = '{"dependencies":{"demo":"^1.0.0","local":"file:/private/data"},"scripts":{"test":"private"}}'

    writeFileSync(join(root, 'package.json'), manifest)

    const output = await createBrief([], root)

    expect(output).toContain('demo (dependencies) · outdated · declared ^1.0.0 · resolves 1.0.0')
    expect(output).not.toContain('private')
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://registry.npmjs.org/demo', 'https://api.osv.dev/v1/querybatch'
    ])
    expect(request.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({
      queries: [{ package: { ecosystem: 'npm', name: 'demo' }, version: '1.0.0' }]
    }))
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(manifest)
  })

  test('resolves workspace catalogs and honors registry and OSV flags', async () => {
    mkdirSync(join(root, 'web'))
    writeFileSync(join(root, 'pnpm-workspace.yml'), 'catalogs:\n  ui:\n    demo: 1.0.0\n')
    writeFileSync(join(root, 'web', 'package.json'), '{"dependencies":{"demo":"catalog:ui"}}')

    const flags = ['--registry-url', 'https://registry.example.org/npm', '--no-osv']
    const output = await createBrief(['web/package.json', ...flags], root)

    expect(output).toContain('declared catalog:ui (1.0.0)')
    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://registry.example.org/npm/demo'])

    const workspace = await createBrief(['pnpm-workspace.yml', ...flags], root)

    expect(workspace).toContain('demo (catalogs.ui)')
  })

  test('rejects malformed input without querying the network', async () => {
    await expect(createBrief([], root)).rejects.toThrow('Could not read package.json')

    writeFileSync(join(root, 'package.json'), '{"dependencies":{}')

    await expect(createBrief([], root)).rejects.toThrow('Fix parse errors in package.json')

    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"npm:/private/path@latest"}}')

    await expect(createBrief([], root)).rejects.toThrow('npm alias on line 1')
    expect(request).not.toHaveBeenCalled()
  })

  test.each([
    ['not a URL'],
    ['file:/private/file'],
    ['https://user:secret@registry.example.org'],
    ['https://registry.example.org/?key=secret']
  ])('rejects invalid registry option %s', async value => {
    await expect(createBrief(['--registry-url', value], root)).rejects.toThrow('Use an HTTP or HTTPS registry URL')
    expect(request).not.toHaveBeenCalled()
  })

  test('rejects unsupported options and manifest types', async () => {
    await expect(createBrief(['--fix'], root)).rejects.toThrow('Invalid brief options')
    await expect(createBrief(['package-lock.json'], root)).rejects.toThrow('Choose one')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('MCP workspace briefs', () => {
  test('binds managed reviews to the local directory Zed supplied at startup', async () => {
    const project = join(root, 'app with spaces')

    mkdirSync(project)
    writeFileSync(join(project, 'package.json'), '{"dependencies":{"demo":"1.0.0"}}')
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(project)
    const review = createWorkspaceReviewer(['--zed-worktree', '--no-osv'])

    cwd.mockReturnValue(root)
    expect(request).not.toHaveBeenCalled()
    await expect(review('../package.json')).rejects.toThrow('relative path')
    await expect(review()).resolves.toContain('demo (dependencies)')
    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://registry.npmjs.org/demo'])
  })

  test('never implicitly binds an MCP client to the home directory or filesystem root', () => {
    const cwd = vi.spyOn(process, 'cwd')

    for (const path of [homedir(), parse(root).root]) {
      cwd.mockReturnValue(path)
      expect(() => createWorkspaceReviewer(['--zed-worktree'])).toThrow('Open a local project folder')
    }

    expect(request).not.toHaveBeenCalled()
  })

  test('requires one existing absolute directory and rejects extra arguments or credentials', () => {
    const file = join(root, 'package.json')

    writeFileSync(file, '{}')

    for (const args of [
      [],
      ['--workspace', '.'],
      ['--workspace', join(root, 'missing')],
      ['--workspace', file],
      ['--workspace', root, '--workspace', root],
      ['--workspace', root, '--zed-worktree'],
      ['--zed-worktree', '--zed-worktree'],
      ['--workspace', root, 'package.json'],
      ['--workspace', root, '--fix'],
      ['--workspace', root, '--registry-url', 'https://secret:token@registry.example.org']
    ]) {
      expect(() => createWorkspaceReviewer(args)).toThrow(BriefError)
      expect(() => createWorkspaceReviewer(args)).not.toThrow(/secret|token|missing/u)
    }

    expect(request).not.toHaveBeenCalled()
  })

  test('defaults to the root manifest and limits registry and OSV queries to the exact selected name', async () => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      dependencies: { demo: '^1.0.0', 'demo-extra': '^1.0.0', private: 'npm:/private/path@latest' },
      scripts: { test: 'secret' }
    }))

    const review = createWorkspaceReviewer(['--workspace', root])

    for (const name of ['', 'DEMO', '*', '--no-osv']) {
      await expect(review(undefined, name)).rejects.toThrow('not declared')
    }

    expect(request).not.toHaveBeenCalled()

    const output = await review(undefined, 'demo')

    expect(output).toContain('demo (dependencies) · outdated')
    expect(output).not.toMatch(/extra|private|secret/u)
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://registry.npmjs.org/demo', 'https://api.osv.dev/v1/querybatch'
    ])
    expect(request.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({
      queries: [{ package: { ecosystem: 'npm', name: 'demo' }, version: '1.0.0' }]
    }))
  })

  test('resolves the nearest catalog and keeps registry options fixed at startup', async () => {
    mkdirSync(join(root, 'web'))

    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'catalog:\n  demo: 2.0.0\n')
    writeFileSync(join(root, 'web', 'pnpm-workspace.yml'), 'catalog:\n  demo: 1.0.0\n')
    writeFileSync(join(root, 'web', 'package.json'), '{"dependencies":{"demo":"catalog:"}}')

    const review = createWorkspaceReviewer(['--workspace', root, '--registry-url', 'https://registry.example.org/npm', '--no-osv'])

    await expect(review('web/package.json')).resolves.toContain('declared catalog: (1.0.0)')
    await expect(review('web/pnpm-workspace.yml')).resolves.toContain('demo (catalog)')
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://registry.example.org/npm/demo', 'https://registry.example.org/npm/demo'
    ])
  })

  test('never resolves catalogs above the configured root', async () => {
    const workspace = join(root, 'web')

    mkdirSync(workspace)

    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'catalog:\n  demo: 1.0.0\n')
    writeFileSync(join(workspace, 'package.json'), '{"dependencies":{"demo":"catalog:"}}')

    const review = createWorkspaceReviewer(['--workspace', workspace])

    await expect(review()).resolves.toContain('unresolved catalog')
    expect(request).not.toHaveBeenCalled()
  })

  test.each([
    '/outside/package.json',
    '../package.json',
    'web/../package.json',
    'web\\..\\package.json',
    'C:\\workspace\\package.json',
    'C:package.json',
    '\\\\share\\project\\package.json',
    'file:///private/package.json',
    '--registry-url=https://example.org/package.json',
    'null\0/package.json',
    '.npmrc',
    'package-lock.json'
  ])('rejects unsupported paths such as %s before reading a manifest', async path => {
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"1.0.0"}}')

    const review = createWorkspaceReviewer(['--workspace', root])

    await expect(review(path)).rejects.toThrow('Choose a relative path')
    expect(request).not.toHaveBeenCalled()
  })

  test('rejects missing and non-regular files without revealing the supplied path', async () => {
    const review = createWorkspaceReviewer(['--workspace', root])

    await expect(review('private/project/package.json')).rejects.toThrow(/^Could not read package\.json\.$/u)

    mkdirSync(join(root, 'package.json'))

    await expect(review()).rejects.toThrow('regular manifest file')
    expect(request).not.toHaveBeenCalled()
  })

  test('rejects symlinks to other files and escapes through linked files or directories', async () => {
    const workspace = join(root, 'web')
    const outside = join(root, 'web-other')

    mkdirSync(workspace)
    mkdirSync(outside)

    writeFileSync(join(outside, 'package.json'), '{"dependencies":{"demo":"1.0.0"}}')
    writeFileSync(join(workspace, '.env'), '{"dependencies":{"secret":"1.0.0"}}')

    symlinkSync(join(outside, 'package.json'), join(workspace, 'package.json'), 'file')
    symlinkSync(outside, join(workspace, 'linked'), 'junction')
    symlinkSync(join(workspace, '.env'), join(workspace, 'pnpm-workspace.yml'), 'file')

    const review = createWorkspaceReviewer(['--workspace', workspace])

    await expect(review()).rejects.toThrow('inside the workspace')
    await expect(review('linked/package.json')).rejects.toThrow('inside the workspace')
    await expect(review('pnpm-workspace.yml')).rejects.toThrow('inside the workspace')
    expect(request).not.toHaveBeenCalled()
  })

  test('enforces the same boundary on automatically discovered catalogs before any network lookup', async () => {
    const workspace = join(root, 'web')

    mkdirSync(workspace)

    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'catalog:\n  demo: 1.0.0\n')
    writeFileSync(join(workspace, 'package.json'), '{"dependencies":{"demo":"catalog:","local":"workspace:*"}}')

    symlinkSync(join(root, 'pnpm-workspace.yaml'), join(workspace, 'pnpm-workspace.yaml'), 'file')

    const review = createWorkspaceReviewer(['--workspace', workspace])

    await expect(review()).rejects.toThrow('inside the workspace')
    // A linked workspace file cannot establish a safe registry policy, even for a focused review.
    await expect(review(undefined, 'local')).resolves.toBe('1 private dependency omitted.')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('private and lockfile-aware reviews', () => {
  test('honors private scopes and aliases before registry and OSV requests, redacting names', async () => {
    writeFileSync(join(root, '.npmrc'), '@inside:registry=https://packages.example.org/\n//packages.example.org/:_authToken=credential')
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: {
      '@inside/tool': '1.0.0', alias: 'npm:@inside/other@^2', demo: '1.0.0', hidden: '1.0.0', secret: '1.0.0'
    } }))

    const review = createWorkspaceReviewer(['--workspace', root, '--exclude', 'hidden', '--exclude', 'secret'])
    const output = await review()

    expect(output).toContain('4 private dependencies omitted')
    expect(output).not.toMatch(/inside|hidden|secret|alias|credential/u)
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://registry.npmjs.org/demo', 'https://api.osv.dev/v1/querybatch'
    ])
    expect(JSON.stringify(request.mock.calls)).not.toMatch(/inside|hidden|secret|credential/u)
  })

  test('does not look up a linked manifest under a different registry policy', async () => {
    const team = join(root, 'team')

    mkdirSync(team)
    writeFileSync(join(team, '.npmrc'), 'registry=https://internal.example.org/')
    writeFileSync(join(team, 'package.json'), '{"dependencies":{"internal":"1.0.0"}}')
    symlinkSync(join(team, 'package.json'), join(root, 'package.json'), 'file')

    const review = createWorkspaceReviewer(['--workspace', root])

    await expect(review()).resolves.toBe('1 private dependency omitted.')
    expect(request).not.toHaveBeenCalled()
  })

  test('keeps nonstandard registries away from public advisory queries', async () => {
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"1.0.0"}}')

    await createBrief(['--registry-url', 'https://custom.example.org/npm'], root)

    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://custom.example.org/npm/demo'])
  })

  test('uses the selected public mirror without forwarding comments, credentials or advisory queries', async () => {
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"1.0.0","@inside/test":"1.0.0"}}')
    writeFileSync(join(root, '.npmrc'), [
      'registry="https://registry.yarnpkg.com/" ; shared',
      '@inside:registry=https://name:secret@internal.example.org/ # local',
      '//registry.yarnpkg.com/:_authToken=secret'
    ].join('\n'))

    const report = await createBrief(['--registry-url', 'https://registry.yarnpkg.com'], root)

    expect(report).toContain('demo (dependencies)')
    expect(report).not.toMatch(/secret|@inside/u)
    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://registry.yarnpkg.com/demo'])
    expect(JSON.stringify(request.mock.calls)).not.toContain('secret')
  })

  test('a cancelled review that completes late cannot replace a newer baseline', async () => {
    const path = join(root, 'package.json')
    const review = createWorkspaceReviewer(['--workspace', root, '--no-osv'])
    let finish: ((response: Response) => void) | undefined
    const controller = new AbortController()

    writeFileSync(path, '{"dependencies":{"demo":"1.0.0"}}')
    request.mockImplementationOnce(() => new Promise(resolve => {
      finish = resolve
    }))

    const stale = review(undefined, undefined, 'review', controller.signal)

    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledOnce()
    })
    controller.abort()
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)

    writeFileSync(path, '{"dependencies":{"demo":"2.0.0"}}')
    await review(undefined, undefined, 'plan')
    finish?.(Response.json({ versions: { '1.0.0': {} } }))
    await expect(stale).rejects.toThrow('cancelled')
    writeFileSync(path, '{"dependencies":{"demo":"1.0.0"}}')
    expect(await review(undefined, undefined, 'verify')).toContain('declared 2.0.0 → 1.0.0')
  })

  test('uses the npm lockfile for advisory lookups and compares lock-only changes', async () => {
    const writeLock = (version: string) => {
      writeFileSync(join(root, 'package-lock.json'), JSON.stringify({
        lockfileVersion: 3,
        packages: { '': { dependencies: { demo: '*' } }, 'node_modules/demo': { version } }
      }))
    }

    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"*"}}')
    writeLock('1.0.0')

    const review = createWorkspaceReviewer(['--workspace', root])

    expect(await review()).toContain('locked 1.0.0')
    expect(request.mock.calls[1]?.[1]?.body).toContain('"version":"1.0.0"')
    expect(await createBrief([], root, 'plan')).toContain('Lockfile refresh')
    writeLock('2.0.0')
    expect(await review(undefined, undefined, 'verify')).toContain('locked 1.0.0 → 2.0.0')
  })

  test('uses shrinkwrap pins for advisories even beside a stale package lock', async () => {
    const lock = (version: string) => JSON.stringify({ lockfileVersion: 1, dependencies: { demo: { version } } })

    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"*"}}')
    writeFileSync(join(root, 'package-lock.json'), lock('2.0.0'))
    writeFileSync(join(root, 'npm-shrinkwrap.json'), lock('1.0.0'))
    expect(await createBrief([], root)).toContain('locked 1.0.0')
    expect(request.mock.calls[1]?.[1]?.body).toContain('"version":"1.0.0"')

    writeFileSync(join(root, 'npm-shrinkwrap.json'), '{')
    expect(await createBrief([], root)).not.toContain('locked 2.0.0')
  })

  test('keeps baselines bounded and isolated between MCP sessions', async () => {
    const review = createWorkspaceReviewer(['--workspace', root])

    for (let index = 0; index < 25; index += 1) {
      mkdirSync(join(root, String(index)))
      writeFileSync(join(root, String(index), 'package.json'), '{}')
      await review(`${index}/package.json`)
    }

    await expect(review('0/package.json', undefined, 'verify')).rejects.toThrow('Review or plan')
    await expect(review('24/package.json', undefined, 'verify')).resolves.toContain('Dependency verification')
    const fresh = createWorkspaceReviewer(['--workspace', root])

    await expect(fresh('24/package.json', undefined, 'verify')).rejects.toThrow('Review or plan')
  })
})
