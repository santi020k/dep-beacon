import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { editorReleases } from './independent-release.mjs'

const server = { name: '@santi020k/dep-beacon-lsp', version: '2.0.0' }
const core = { name: '@santi020k/dep-beacon-core', version: '2.0.0' }

test('an LSP-only release prepares Zed without republishing VS Code', () => {
  assert.deepEqual(editorReleases('2.0.0', '2.0.0', server, [server]), { vscode: false, zed: true })
})

test('VS Code can release independently of npm publications', () => {
  assert.deepEqual(editorReleases('2.0.9', '2.0.10', server, []), { vscode: true, zed: false })

  assert.deepEqual(editorReleases('2.0.9', '2.1.0', server, [core, server]), { vscode: true, zed: true })
})

test('core-only publications, old LSP versions and unchanged releases skip both editors', () => {
  for (const published of [[core], [{ ...server, version: '1.1.4' }], []]) {
    assert.deepEqual(editorReleases('2.0.0', '2.0.0', server, published), { vscode: false, zed: false })
  }

  assert.equal(editorReleases('2.1.0', '2.0.0', server, []).vscode, false)

  assert.throws(() => editorReleases('', '2.0.0', server, []), /Invalid editor release metadata/u)
})

test('release PRs skip delivery and recovery retains its verified artifact path', () => {
  const extension = createRequire(new URL('../packages/vscode-dep-beacon/package.json', import.meta.url))
  const { parse } = extension('yaml')
  const workflow = parse(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'))
  const { steps } = workflow.jobs.release
  const selection = steps.find(step => step.id === 'editors')

  assert.ok(selection.if.includes('!inputs.recover_published'))

  assert.ok(selection.if.includes("steps.changesets.outputs['has-changesets'] == 'false'"))

  assert.ok(selection.if.includes("steps.changesets.outputs['pr-number'] == ''"))

  const condition = name => steps.find(step => step.name === name).if
  const recovery = "steps.recovery.outputs.published == 'true'"
  const vscode = `${recovery} || steps.editors.outputs.vscode == 'true'`

  assert.equal(condition('Package VS Code extension from the verified release source'), vscode)

  assert.equal(condition('Publish VS Code extension'), vscode)

  assert.equal(condition('Prepare Zed registry update'), `${recovery} || steps.editors.outputs.zed == 'true'`)
})
