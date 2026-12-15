import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ESLint } from 'eslint'

import configuration from '../eslint.config.js'

const formatsRequire = createRequire(import.meta.resolve('@santi020k/eslint-config-formats'))
const pluginRequire = createRequire(formatsRequire.resolve('eslint-plugin-mdx'))
const parserRequire = createRequire(pluginRequire.resolve('eslint-mdx'))
const engineRequire = createRequire(parserRequire.resolve('unified-engine'))
const { glob } = engineRequire('glob')
const extensionRequire = createRequire(new URL('../packages/vscode-dep-beacon/package.json', import.meta.url))
const { publisher, scripts, version } = extensionRequire('./package.json')
const { getOIDCCredential } = extensionRequire('@vscode/vsce/out/oidc')
const packagerRequire = createRequire(extensionRequire.resolve('@vscode/vsce'))
const { minimatch } = packagerRequire('minimatch')
const clientRequire = createRequire(packagerRequire.resolve('typed-rest-client/HttpClient'))
const query = clientRequire('qs')
const docsRequire = createRequire(new URL('../apps/docs/package.json', import.meta.url))
const astroRequire = createRequire(docsRequire.resolve('astro/package.json'))
const { optimize } = astroRequire('svgo')
const optimizerRequire = createRequire(astroRequire.resolve('svgo'))
const selectors = optimizerRequire('css-what')

test('Markdown toolchain glob preserves ignored files and cancellation', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'beacon-glob-'))

  context.after(() => rm(directory, { recursive: true, force: true }))

  for (const path of ['docs', 'node_modules/fixture']) await mkdir(join(directory, path), { recursive: true })

  await writeFile(join(directory, 'docs/guide.md'), '# Guide')

  await writeFile(join(directory, 'node_modules/fixture/hidden.md'), '# Hidden')

  assert.deepEqual(await glob('**/*.md', { cwd: directory, ignore: ['node_modules/**'] }), ['docs/guide.md'])

  const controller = new AbortController()

  controller.abort(new Error('Fixture cancelled'))

  await assert.rejects(glob('**/*', { cwd: directory, signal: controller.signal }), /Fixture cancelled/u)
})

test('shared import rule preserves patched matcher boundaries', async () => {
  const entry = (await configuration).find(config => config.plugins?.import)

  assert.ok(entry)

  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: [{
      plugins: { 'import-x': entry.plugins.import },
      rules: { 'import-x/no-internal-modules': ['error', { forbid: ['**/internal/**'] }] },
    }],
  })

  const denied = await eslint.lintText('import value from "./internal/secret.js"', { filePath: 'fixture.js' })
  const allowed = await eslint.lintText('import value from "./public.js"', { filePath: 'fixture.js' })

  assert.equal(denied[0].messages.length, 1)

  assert.equal(denied[0].messages[0].ruleId, 'import-x/no-internal-modules')

  assert.equal(allowed[0].messages.length, 0)
})

test('extension packaging distinguishes literal file names from brace patterns', () => {
  const pattern = 'images/{small,large}.svg'
  const literal = minimatch.escape(pattern, { magicalBraces: true })

  assert.equal(minimatch('images/small.svg', pattern, { dot: true }), true)

  assert.equal(minimatch('images/small.svg', literal, { dot: true }), false)

  assert.equal(minimatch(pattern, literal, { dot: true }), true)
})

test('extension publisher query dependency preserves encoding and prototype protection', () => {
  const original = { search: 'a+b & c', version }

  assert.deepEqual(query.parse(query.stringify(original)), original)

  assert.deepEqual(query.parse('[__proto__]=polluted&[constructor]=polluted', { depth: 0 }), {})

  assert.throws(() => query.parse('item[]=a&item[]=b', { arrayLimit: 1, throwOnLimitExceeded: true }), RangeError)
})

test('VSCE preflight uses the same federated identity exchange as publishing', async () => {
  assert.match(scripts['publish:vsce'], / --oidc\b/u)

  assert.doesNotMatch(scripts['publish:vsce'], / --pat\b/u)

  const environment = {
    GITHUB_ACTIONS: 'true',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.example.test/identity',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-fixture',
  }

  const calls = []

  const request = (url, options) => {
    calls.push({ url: new URL(url), ...options })

    const body = options.method === 'GET' ? { value: 'identity-fixture' } : { credential: 'exchange-fixture' }

    return { statusCode: 200, readBody: () => JSON.stringify(body) }
  }

  assert.equal(await getOIDCCredential(publisher, { environment, request }), 'exchange-fixture')

  assert.deepEqual(calls.map(call => call.method), ['GET', 'POST'])

  assert.equal(calls[0].url.searchParams.get('audience'), 'marketplace.visualstudio.com')

  assert.equal(calls[1].url.pathname, '/_apis/gallery/token')

  assert.ok(calls[1].url.searchParams.has('api-version'))

  assert.equal(calls[1].headers.Authorization, 'FederatedToken identity-fixture')

  assert.deepEqual(JSON.parse(calls[1].body), { publisherName: publisher })

  await assert.rejects(getOIDCCredential(publisher, { environment: {}, request }), /No supported OIDC provider/u)
})

test('Astro SVG optimization keeps escaped commas inside a single selector', () => {
  const selector = String.raw`g > path.badge\,active`
  const parsed = selectors.parse(selector)

  assert.equal(parsed.length, 1)

  assert.deepEqual(selectors.parse(selectors.stringify(parsed)), parsed)

  const path = '<path class="badge,active" d="M0 0h1"/>'
  const svg = `<svg><style>${selector} { fill: red }</style><g>${path}</g>${path}</svg>`
  const { data } = optimize(svg, { plugins: ['inlineStyles'] })

  assert.match(data, /<g><path [^>]*style="fill:red"/u)

  assert.ok(data.endsWith(`</g>${path}</svg>`))

  assert.doesNotMatch(data, /<style/u)
})
