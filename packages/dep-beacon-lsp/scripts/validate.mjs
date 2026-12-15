import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const packageRoot = resolve(import.meta.dirname, '..')
const extensionRoot = resolve(packageRoot, '../../extensions/dep-beacon-lsp')
const packageJson = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'))
const manifest = readFileSync(resolve(extensionRoot, 'extension.toml'), 'utf8')
const cargo = readFileSync(resolve(extensionRoot, 'Cargo.toml'), 'utf8')
const cargoLock = readFileSync(resolve(extensionRoot, 'Cargo.lock'), 'utf8')
const adapterSource = readFileSync(resolve(extensionRoot, 'src/lib.rs'), 'utf8')
const installer = readFileSync(resolve(extensionRoot, 'src/server.rs'), 'utf8')
const manifestVersion = /^version = "([^"]+)"$/m.exec(manifest)?.[1]
const cargoVersion = /^version = "([^"]+)"$/m.exec(cargo)?.[1]
const cargoLockVersion = /\[\[package\]\]\nname = "dep-beacon-lsp"\nversion = "([^"]+)"\n/.exec(cargoLock)?.[1]

if (
  manifestVersion !== packageJson.version ||
  cargoVersion !== packageJson.version ||
  cargoLockVersion !== packageJson.version
) {
  throw new Error(`Version mismatch: package=${packageJson.version}, extension=${manifestVersion}, cargo=${cargoVersion}, lock=${cargoLockVersion}.`)
}

for (const path of ['LICENSE', 'README.md', 'dist/server.cjs', 'skills/dep-beacon/SKILL.md']) {
  if (!existsSync(resolve(packageRoot, path))) throw new Error(`Missing required language server file: ${path}`)
}

const bundledServer = readFileSync(resolve(packageRoot, 'dist/server.cjs'), 'utf8')

const cliHelp = execFileSync(process.execPath, [packageJson.bin['dep-beacon-lsp'], '--help'], {
  cwd: packageRoot,
  encoding: 'utf8',
  timeout: 15_000
})

if (!cliHelp.includes('--mcp-config') || !cliHelp.includes('--brief')) {
  throw new Error('The packaged CLI must expose the brief and MCP configuration commands.')
}

const requiredServerFeatures = [
  ['code actions', 'codeActionProvider: true'],
  ['Dep Beacon hover', 'hoverProvider: true'],
  ['inline dependency status', 'inlayHintProvider: true'],
  ['bulk dependency updates', 'Update all compatible dependencies'],
  ['pnpm catalog updates', 'in pnpm catalog']
]

for (const [feature, marker] of requiredServerFeatures) {
  if (!bundledServer.includes(marker)) throw new Error(`Bundled language server is missing ${feature}.`)
}

// Exercise the packaged entry point exactly as Zed starts it. Discovery needs no network or model.
const messages = [
  {
    id: 1,
    method: 'initialize',
    params: { capabilities: {}, clientInfo: { name: 'Zed', version: '1.32.0' }, protocolVersion: '2025-11-25' }
  },
  { method: 'notifications/initialized' },
  { id: 2, method: 'tools/list' },
  { id: 3, method: 'prompts/list' }
]

const output = execFileSync(process.execPath, ['dist/server.cjs', '--mcp', '--zed-worktree'], {
  cwd: packageRoot,
  encoding: 'utf8',
  input: messages.map(message => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join(''),
  timeout: 15_000
})

const replies = output.trim().split('\n').map(line => JSON.parse(line))
const tools = replies.find(reply => reply.id === 2)?.result?.tools

const hasTools = ['review_dependencies', 'plan_updates', 'verify_updates'].every(name => (
  tools?.some(item => item.name === name && item.annotations?.readOnlyHint)
))

const prompt = replies.find(reply => reply.id === 3)?.result?.prompts?.find(item => item.name === 'dep-beacon-review')

if (replies.find(reply => reply.id === 1)?.result?.serverInfo?.version !== packageJson.version ||
  !hasTools || !prompt || prompt.arguments?.length !== 1 || prompt.arguments[0].name !== 'manifest') {
  throw new Error('Zed could not discover the matching read-only tools and prompt in the bundled server.')
}

for (const path of ['Cargo.toml', 'LICENSE', 'README.md', 'extension.toml', 'src/lib.rs']) {
  if (!existsSync(resolve(extensionRoot, path))) throw new Error(`Missing required Zed extension file: ${path}`)
}

if (!manifest.includes('[language_servers.dep-beacon]')) {
  throw new Error('extension.toml does not register the Dep Beacon language server.')
}

if (!manifest.includes('[context_servers.dep-beacon]') || !adapterSource.includes('fn context_server_command(') ||
  !adapterSource.includes('"--mcp".into(), "--zed-worktree".into()')) {
  throw new Error('The Zed extension must register the managed Dep Beacon MCP server for local projects.')
}

if (!installer.includes('zed::npm_install_package(PACKAGE_NAME, PACKAGE_VERSION)?') ||
  !installer.includes('env!("CARGO_PKG_VERSION")') || [adapterSource, installer].some(source => source.includes('worktree.which('))) {
  throw new Error('The Zed adapter must install the matching language-server package instead of a PATH binary.')
}

if (!adapterSource.includes('.join(SERVER_PATH)')) {
  throw new Error('The Zed adapter must resolve the managed language-server path from its extension work directory.')
}

process.stdout.write(`Validated Dep Beacon ${packageJson.version} for Zed.\n`)
