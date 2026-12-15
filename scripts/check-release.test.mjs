import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { checkRelease } from './check-release.mjs'

const products = [
  ['packages/dep-beacon-core', '@santi020k/dep-beacon-core', '2.4.7'],
  ['packages/dep-beacon-lsp', '@santi020k/dep-beacon-lsp', '2.3.0'],
  ['packages/vscode-dep-beacon', 'vscode-dep-beacon', '2.0.9'],
  ['apps/docs', '@santi020k/dep-beacon-docs', '2.1.2']
]

const branch = 'release/v2.0.0'

const fixture = context => {
  const root = mkdtempSync(join(tmpdir(), 'beacon-release-'))

  context.after(() => rmSync(root, { recursive: true, force: true }))

  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })

    writeFileSync(join(root, path), text)
  }

  const manifest = (directory, name, version) => write(`${directory}/package.json`, JSON.stringify({
    name, version, private: directory.startsWith('apps/') || name === 'vscode-dep-beacon'
  }))

  write('package.json', JSON.stringify({ name: 'tooling', private: true, version: '0.0.0' }))

  manifest('packages/dep-beacon-core/examples/demo', 'example', '1.0.0')

  for (const [directory, name, version] of products) {
    manifest(directory, name, version)

    if (directory.startsWith('packages/')) write(`${directory}/CHANGELOG.md`, `# ${name}\n\n## ${version}\n`)
  }

  write('extensions/dep-beacon-lsp/extension.toml', 'version = "2.3.0"\n')

  write('extensions/dep-beacon-lsp/Cargo.toml', '[package]\nversion = "2.3.0"\n')

  write('extensions/dep-beacon-lsp/Cargo.lock', '[[package]]\nname = "dep-beacon-lsp"\nversion = "2.3.0"\n')

  return { root, manifest, write }
}

test('the branch constrains only the product major, excluding tooling and nested examples', context => {
  const { root } = fixture(context)

  assert.equal(checkRelease(root, { branch }), '2')

  assert.throws(() => checkRelease(root, { branch: 'release/v3.0.0' }), /major 3/u)

  for (const name of ['main', 'release/v2', 'release/v2.01.0', 'release/v2.1.0-extra']) {
    assert.throws(() => checkRelease(root, { branch: name }), /release\/vX.Y.Z/u)
  }
})

test('all apps and packages, including private workspaces and new directories, share the major', context => {
  const { root, manifest } = fixture(context)

  for (const [directory, name, version] of products) {
    manifest(directory, name, '3.0.0')

    assert.throws(() => checkRelease(root), /one shared major/u)

    manifest(directory, name, version)
  }

  manifest('apps/dashboard', 'dashboard', '1.0.0')

  assert.throws(() => checkRelease(root), /dashboard@1.0.0/u)

  manifest('apps/dashboard', 'dashboard', 'invalid')

  assert.throws(() => checkRelease(root), /version in X.Y.Z/u)
})

test('only the release branch requires each package changelog to match its own version', context => {
  const { root, write } = fixture(context)

  write('packages/dep-beacon-lsp/CHANGELOG.md', '## 2.3.01\n')

  assert.equal(checkRelease(root), '2')

  assert.throws(() => checkRelease(root, { branch }), /needs a changelog entry for 2.3.0/u)
})

test('every Zed manifest and the Cargo lock must match the current language server exactly', context => {
  for (const file of ['extension.toml', 'Cargo.toml', 'Cargo.lock']) {
    const { root, write } = fixture(context)

    write(`extensions/dep-beacon-lsp/${file}`, '[[package]]\nname = "dep-beacon-lsp"\nversion = "2.3.1"\n')

    assert.throws(() => checkRelease(root), /must match dep-beacon-lsp 2.3.0/u)
  }
})

test('plans may change minor or patch versions independently, but must coordinate major changes', context => {
  const { root } = fixture(context)
  const projected = releases => checkRelease(root, { plan: { releases } })
  const nextMajor = products.map(([, name]) => ({ name, newVersion: '3.0.0' }))

  assert.equal(projected([{ name: 'vscode-dep-beacon', newVersion: '2.1.0' }]), '2')

  assert.equal(projected([{ name: '@santi020k/dep-beacon-lsp', newVersion: '2.3.1' }]), '2')

  assert.equal(projected(nextMajor), '3')

  assert.throws(() => projected(nextMajor.slice(0, -1)), /docs@2.1.2/u)

  assert.throws(() => projected(nextMajor.slice(0, 1)), /one shared major/u)

  assert.throws(() => projected([{ name: 'vscode-dep-beacon' }]), /newVersion/u)

  assert.throws(() => checkRelease(root, { plan: {} }), /releases array/u)
})

test('both CI modes work outside a release branch without checking generated changelogs', context => {
  const { root, write } = fixture(context)
  const script = join(root, 'scripts/check-release.mjs')

  const run = (...args) => execFileSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8', env: { RELEASE_BRANCH: 'main' }
  })

  mkdirSync(dirname(script))

  copyFileSync(new URL('./check-release.mjs', import.meta.url), script)

  write('packages/dep-beacon-core/CHANGELOG.md', '')

  write('plan.json', JSON.stringify({ releases: products.map(([, name]) => ({ name, newVersion: '3.0.0' })) }))

  assert.match(run('--check-majors'), /major 2/u)

  assert.match(run('--check-plan', 'plan.json'), /major 3/u)
})
