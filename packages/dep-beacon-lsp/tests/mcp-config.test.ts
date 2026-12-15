import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { createMcpConfig } from '../src/mcp-config.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dep beacon config '))
})

afterEach(() => {
  rmSync(root, { force: true, recursive: true })
})

const args = () => [
  realpathSync(import.meta.filename), '--mcp', '--workspace', realpathSync(root), '--no-osv', '--exclude', '@internal'
]

describe('MCP config snippets', () => {
  test.each([
    ['cursor', 'mcpServers'],
    ['claude', 'mcpServers'],
    ['vscode', 'servers'],
    ['zed', 'context_servers']
  ])('prints project-specific JSON for %s without writing settings', (client, section) => {
    const config = createMcpConfig([client, '--no-osv', '--exclude', '@internal'], root, import.meta.filename)

    expect(JSON.parse(config)).toEqual({
      [section]: {
        'dep-beacon': { args: args(), command: process.execPath, ...(client === 'vscode' ? { type: 'stdio' } : {}) }
      }
    })
    expect(readdirSync(root)).toEqual([])
  })

  test('uses a Codex TOML table and native absolute paths', () => {
    const config = createMcpConfig(['codex', '--no-osv', '--exclude', '@internal'], root, import.meta.filename)

    expect(config).toEqual([
      '[mcp_servers.dep-beacon]', `command = ${JSON.stringify(process.execPath)}`, `args = ${JSON.stringify(args())}`
    ].join('\n'))
    expect(readdirSync(root)).toEqual([])
  })

  test('rejects an unknown client, an overridden workspace or a malformed exclusion', () => {
    expect(() => createMcpConfig(['anywhere'], root, import.meta.filename)).toThrow('Choose an MCP client')
    expect(() => createMcpConfig(['zed', '--workspace', '/'], root, import.meta.filename)).toThrow('Invalid MCP options')
    expect(() => createMcpConfig(['cursor', '--exclude', 'name with spaces'], root, import.meta.filename)).toThrow('--exclude')
  })
})
