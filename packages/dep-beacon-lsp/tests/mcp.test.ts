import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'

import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import * as z from 'zod'

import { startMcpServer } from '../src/mcp.js'

const request = vi.fn<typeof fetch>()
const briefSchema = z.object({
  result: z.object({
    content: z.tuple([z.object({ text: z.string().trim(), type: z.literal('text') })]),
    isError: z.literal(false).optional()
  })
})
const briefText = (response: unknown): string => briefSchema.parse(response).result.content[0].text
const promptSchema = z.object({
  result: z.object({
    messages: z.tuple([z.object({
      content: z.object({ text: z.string().trim(), type: z.literal('text') }),
      role: z.literal('user')
    })])
  })
})
const promptName = 'dep-beacon-review'
const source = JSON.stringify({
  dependencies: { demo: '1.0.0', local: 'file:/private/source', other: 'workspace:*' },
  scripts: { test: 'omit-this-script' }
})

const connect = (root: string) => {
  const input = new PassThrough()
  const output = new PassThrough()
  const lines = createInterface({ input: output })
  const replies = lines[Symbol.asyncIterator]()
  const transport = new StdioServerTransport(input, output)
  const args = ['--workspace', root, '--registry-url', 'https://registry.example.org', '--no-osv']
  const server = startMcpServer(args, '1.0.0', transport)
  let id = 0

  const begin = (method: string, params: object) => {
    id += 1
    input.write(`${JSON.stringify({ id, jsonrpc: '2.0', method, params })}\n`)

    return id
  }

  const send = async (method: string, params: object = {}): Promise<unknown> => {
    const requestId = begin(method, params)
    const reply = await replies.next()

    if (reply.done) throw new Error('Expected an MCP response.')

    const message: unknown = JSON.parse(reply.value)

    expect(message).toMatchObject({ id: requestId, jsonrpc: '2.0' })

    return message
  }

  return {
    begin,
    call: (args: object, name = 'review_dependencies') => send('tools/call', { arguments: args, name }),
    cancel(requestId: number) {
      input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } })}\n`)
    },
    async close() {
      await server.close()
      lines.close()
      input.destroy()
      output.destroy()
    },
    async initialize() {
      const response = await send('initialize', {
        capabilities: {},
        clientInfo: { name: 'Zed', version: '1.32.0' },
        protocolVersion: '2025-11-25'
      })

      input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')

      return response
    },
    send
  }
}

let root: string
let client: ReturnType<typeof connect>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dep-beacon-mcp-'))

  writeFileSync(join(root, 'package.json'), source)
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

  client = connect(root)
})

afterEach(async () => {
  await client.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(root, { force: true, recursive: true })
})

describe('MCP stdio integration', () => {
  test('negotiates with Zed and lists the three read-only tools without opening a manifest', async () => {
    rmSync(join(root, 'package.json'))

    expect(await client.initialize()).toMatchObject({
      result: { protocolVersion: '2025-11-25', serverInfo: { name: 'dep-beacon', version: '1.0.0' } }
    })

    const tools = await client.send('tools/list')

    expect(tools).toMatchObject({
      result: {
        tools: [{
          annotations: { openWorldHint: true, readOnlyHint: true },
          inputSchema: { additionalProperties: false, properties: { manifest: {}, packageName: {} } },
          name: 'review_dependencies'
        }, {
          annotations: { readOnlyHint: true },
          name: 'plan_updates'
        }, {
          annotations: { readOnlyHint: true },
          name: 'verify_updates'
        }]
      }
    })

    expect(JSON.stringify(tools)).toContain('Verify fixed ranges, preserve catalog references and flag major upgrades.')
    expect(request).not.toHaveBeenCalled()
  })

  test('exposes a single optional manifest argument for the Zed slash command', async () => {
    expect(await client.initialize()).toMatchObject({ result: { capabilities: { prompts: {} } } })
    expect(await client.send('prompts/list')).toMatchObject({
      result: { prompts: [{ arguments: [{ name: 'manifest', required: false }], name: promptName }] }
    })
  })

  test.each([undefined, 'apps/web/package.json', 'packages/team tools/pnpm-workspace.yml'])(
    'returns the bundled skill and review arguments for %s without opening a manifest',
    async manifest => {
      rmSync(join(root, 'package.json'))
      await client.initialize()

      const response = await client.send('prompts/get', {
        arguments: manifest === undefined ? undefined : { manifest },
        name: promptName
      })
      const { text } = promptSchema.parse(response).result.messages[0].content
      const skill = readFileSync(new URL('../skills/dep-beacon/SKILL.md', import.meta.url), 'utf8')
      const body = skill.slice(skill.indexOf('# ')).trim()

      expect(text.startsWith(body)).toBe(true)
      expect(text).not.toContain('name: dep-beacon')
      expect(text).toContain(JSON.stringify({ manifest: manifest ?? 'package.json' }))
      expect(request).not.toHaveBeenCalled()
    }
  )

  test.each([
    { manifest: '../package.json' },
    { manifest: '/tmp/package.json' },
    { manifest: 'C:\\app\\package.json' },
    { manifest: 'apps/README.md' },
    { manifest: 'apps/\n```\n/package.json' },
    { packageName: 'demo' }
  ])('rejects unsafe paths or extra prompt arguments %o', async input => {
    await client.initialize()

    const response = await client.send('prompts/get', { arguments: input, name: promptName })

    expect(response).toMatchObject({ error: { code: -32_602 } })
    expect(request).not.toHaveBeenCalled()
  })

  test('uses startup settings and returns just the saved dependency brief', async () => {
    await client.initialize()

    const response = await client.call({})

    expect(briefText(response)).toContain('demo (dependencies) · outdated')
    expect(JSON.stringify(response)).not.toMatch(/omit-this-script|private\/source/u)
    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://registry.example.org/demo'])
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(source)
  })

  test('limits a pnpm review to the requested package and rereads after edits', async () => {
    const manifest = 'pnpm-workspace.yaml'
    const path = join(root, manifest)
    const input = { manifest, packageName: 'demo' }

    await client.initialize()
    writeFileSync(path, 'catalog:\n  demo: 1.0.0\n  other: 1.0.0\n')

    expect(briefText(await client.call(input))).toContain('demo (catalog) · outdated')

    writeFileSync(path, 'catalog:\n  demo: 2.0.0\n')

    expect(briefText(await client.call(input))).toContain('declared 2.0.0')
    expect(request.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('https://registry.example.org/demo'))
  })

  test('shows every declaration of a selected dependency even when both ranges are current', async () => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      dependencies: { demo: 'catalog:ui', other: 'workspace:*' },
      peerDependencies: { demo: '^1 || ^2' }
    }))

    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'catalogs:\n  ui:\n    demo: ^2.0.0\n')

    await client.initialize()

    const text = briefText(await client.call({ packageName: 'demo' }))

    expect(text).toContain('demo (dependencies) · up-to-date · declared catalog:ui (^2.0.0)')
    expect(text).toContain('demo (peerDependencies) · up-to-date · declared ^1 || ^2')
    expect(text).not.toContain('other')
  })

  test('refuses workspace escapes and unexpected options without disclosing local paths', async () => {
    await client.initialize()

    const response = await client.call({ manifest: '../package.json' })

    expect(response).toMatchObject({ result: { isError: true } })
    expect(JSON.stringify(response)).not.toContain(root)

    const badOption = await client.call({ registryUrl: 'https://unauthorized.example.org' })

    expect(badOption).toMatchObject({ result: { isError: true } })
    expect(JSON.stringify(badOption)).not.toContain('unauthorized.example.org')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('MCP plans and verification', () => {
  test('forwards stdio cancellation to an in-flight registry lookup without establishing a baseline', async () => {
    await client.initialize()
    let finish: ((response: Response) => void) | undefined

    request.mockImplementationOnce(() => new Promise(resolve => {
      finish = resolve
    }))
    const requestId = client.begin('tools/call', { arguments: {}, name: 'review_dependencies' })

    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledOnce()
    })
    client.cancel(requestId)
    await vi.waitFor(() => {
      expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    })
    finish?.(Response.json({ versions: { '1.0.0': {} } }))
    await expect(client.call({}, 'verify_updates')).resolves.toMatchObject({ result: { isError: true } })
    expect(request).toHaveBeenCalledOnce()
  })

  test('compares to a review of the same manifest and filter without changing its baseline', async () => {
    await client.initialize()

    await expect(client.call({}, 'verify_updates')).resolves.toMatchObject({ result: { isError: true } })
    expect(request).not.toHaveBeenCalled()

    const plan = briefText(await client.call({}, 'plan_updates'))

    expect(plan).toContain('Dependency update plan')
    expect(plan).toContain('Major updates')
    await expect(client.call({ packageName: 'demo' }, 'verify_updates')).resolves.toMatchObject({ result: { isError: true } })
    await expect(client.call({ manifest: 'sub/package.json' }, 'verify_updates')).resolves.toMatchObject({ result: { isError: true } })

    writeFileSync(join(root, 'package.json'), '{"dependencies":{"demo":"2.0.0"}}')

    const report = briefText(await client.call({}, 'verify_updates'))

    expect(report).toContain('declared 1.0.0 → 2.0.0')
    expect(report).toContain('no confirmed lockfile change')
    expect(briefText(await client.call({}, 'verify_updates'))).toBe(report)
  })

  test('verifies a removed selected dependency without querying unrelated packages', async () => {
    await client.initialize()

    const filter = { packageName: 'demo' }

    await client.call(filter)
    request.mockClear()
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"sensitive":"1.0.0"}}')

    const report = briefText(await client.call(filter, 'verify_updates'))

    expect(report).toContain('Removed demo')
    expect(report).not.toContain('sensitive')
    expect(request).not.toHaveBeenCalled()
  })

  test('rechecks privacy rules on the earlier alias even after removal', async () => {
    await client.initialize()
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"alias":"npm:@inside/tool@1.0.0"}}')
    await client.call({})
    writeFileSync(join(root, '.npmrc'), '@inside:registry=https://internal.example.org/')
    writeFileSync(join(root, 'package.json'), '{}')

    const report = briefText(await client.call({}, 'verify_updates'))

    expect(report).toContain('private')
    expect(report).not.toMatch(/alias|@inside/u)
  })
})
