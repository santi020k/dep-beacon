import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const core = createRequire(new URL('../packages/dep-beacon-core/package.json', import.meta.url))
const { gt, valid } = core('semver')

// Changesets lists npm publications only. The VS Code extension is a private workspace.
export const editorReleases = (previous, current, server, published) => {
  if (!valid(previous) || !valid(current) || !valid(server.version) || !Array.isArray(published)) {
    throw new Error('Invalid editor release metadata.')
  }

  return {
    vscode: gt(current, previous),
    zed: published.some(pkg => pkg.name === server.name && pkg.version === server.version),
  }
}

if (import.meta.main) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const base = process.env.BASE_SHA || git('rev-parse', 'HEAD^')

  if (git('rev-parse', 'HEAD') !== process.env.GITHUB_SHA || !/^[a-f0-9]{40}$/u.test(base)) {
    throw new Error('Expected a verified release commit and base SHA.')
  }

  git('merge-base', '--is-ancestor', base, 'HEAD')

  const manifest = 'packages/vscode-dep-beacon/package.json'
  const previous = JSON.parse(git('show', `${base}:${manifest}`)).version
  const current = JSON.parse(readFileSync(manifest, 'utf8')).version
  const server = JSON.parse(readFileSync('packages/dep-beacon-lsp/package.json', 'utf8'))
  const { vscode, zed } = editorReleases(previous, current, server, JSON.parse(process.env.PUBLISHED_PACKAGES))

  appendFileSync(process.env.GITHUB_OUTPUT, `vscode=${vscode}\nzed=${zed}\n`)
}
