import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const adapter = resolve(root, 'extensions/dep-beacon-lsp')
const output = resolve(root, 'dist/zed-extension')

mkdirSync(resolve(output, 'src'), { recursive: true })

for (const file of ['Cargo.lock', 'Cargo.toml', 'extension.toml', 'LICENSE', 'src/lib.rs']) {
  copyFileSync(resolve(adapter, file), resolve(output, file))
}

// Use the same adapter and manifest, but embed the local build instead of fetching it from npm.
copyFileSync(resolve(import.meta.dirname, '../dist/server.cjs'), resolve(output, 'server.cjs'))

copyFileSync(resolve(import.meta.dirname, 'dev-server.rs'), resolve(output, 'src/server.rs'))

process.stdout.write(`Select ${output} in Zed's “zed: install dev extension” dialog.\n`)
