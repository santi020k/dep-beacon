import { describe, expect, test, vi } from 'vitest'

import {
  analyzeDependencies,
  analyzeDependency,
  createEmptyCatalogSnapshot,
  NpmRegistryClient,
  OsvClient,
  parsePackageJsonManifest,
  type VulnerabilitySummary
} from '../src/index.js'

const packument = (name: string, versions: readonly string[], latest: string): unknown => ({
  'dist-tags': {
    latest
  },
  name,
  versions: Object.fromEntries(versions.map(version => [version, {}]))
})

const fetchInputToUrl = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()

  return input.url
}

const registryFetch: typeof fetch = input => {
  const url = fetchInputToUrl(input)
  const packageName = decodeURIComponent(url.split('/').at(-1) ?? '')

  if (packageName === 'missing-package') {
    return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404 }))
  }

  return Promise.resolve(new Response(JSON.stringify(packument(packageName, [
    '1.0.0',
    '1.0.1',
    '1.1.0',
    '2.0.0',
    '2.1.0'
  ], '2.1.0')), {
    headers: {
      'content-type': 'application/json'
    },
    status: 200
  }))
}

const osvFetch: typeof fetch = input => {
  const url = fetchInputToUrl(input)

  if (url.endsWith('/v1/querybatch')) {
    return Promise.resolve(new Response(JSON.stringify({
      results: [{
        vulns: [{ id: 'OSV-2026-1' }]
      }]
    }), { status: 200 }))
  }

  return Promise.resolve(new Response(JSON.stringify({
    aliases: ['GHSA-demo'],
    database_specific: {
      severity: 'HIGH'
    },
    id: 'OSV-2026-1'
  }), { status: 200 }))
}

const firstDependency = (text: string) => {
  const dependency = parsePackageJsonManifest(text).dependencies.at(0)

  if (!dependency) throw new Error('Expected test manifest to include a dependency.')

  return dependency
}

describe('dependency analysis', () => {
  test('calculates next minor, next major, latest, and outdated status', async () => {
    const dependency = firstDependency(`{
  "dependencies": {
    "demo": "^1.0.0"
  }
}`)
    const registryClient = new NpmRegistryClient({ fetch: registryFetch })
    const analysis = await analyzeDependency(dependency, { registryClient })

    expect(analysis.status).toBe('outdated')
    expect(analysis.targets).toMatchObject({
      current: '1.1.0',
      latest: '2.1.0',
      nextMajor: '2.1.0'
    })
  })

  test('marks package versions that do not exist as missing', async () => {
    const dependency = firstDependency(`{
  "dependencies": {
    "demo": "^9.0.0"
  }
}`)
    const registryClient = new NpmRegistryClient({ fetch: registryFetch })
    const analysis = await analyzeDependency(dependency, { registryClient })

    expect(analysis.status).toBe('missing')
    expect(analysis.exists).toBe(false)
  })

  test('resolves pnpm catalog references before analyzing', async () => {
    const dependency = firstDependency(`{
  "dependencies": {
    "demo": "catalog:"
  }
}`)
    const catalogs = createEmptyCatalogSnapshot()

    catalogs.default.set('demo', '^1.0.0')

    const registryClient = new NpmRegistryClient({ fetch: registryFetch })
    const analysis = await analyzeDependency(dependency, {
      catalogSnapshot: catalogs,
      registryClient
    })

    expect(analysis.displaySpec).toBe('catalog: (^1.0.0)')
    expect(analysis.targets.current).toBe('1.1.0')
  })

  test('limits concurrent registry requests for large workspaces', async () => {
    const dependencies = parsePackageJsonManifest(JSON.stringify({
      dependencies: Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`demo-${index}`, '^1.0.0']))
    })).dependencies
    let activeRequests = 0
    let maximumActiveRequests = 0
    const registryClient = new NpmRegistryClient({
      fetch: async url => {
        activeRequests += 1
        maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests)

        await new Promise(resolve => setTimeout(resolve, 2))

        activeRequests -= 1

        const packageName = decodeURIComponent(url.split('/').at(-1) ?? '')

        return new Response(JSON.stringify(packument(packageName, ['1.0.0'], '1.0.0')), { status: 200 })
      }
    })

    const analyses = await analyzeDependencies(dependencies, { registryClient })

    expect(analyses).toHaveLength(24)
    expect(maximumActiveRequests).toBeLessThanOrEqual(8)
    expect(analyses.every(({ status }) => status === 'up-to-date')).toBe(true)
  })

  test('shares the registry request limit across concurrent analyses', async () => {
    let activeRequests = 0
    let maximumActiveRequests = 0
    const fetcher: typeof fetch = async url => {
      activeRequests += 1
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests)

      await new Promise(resolve => setTimeout(resolve, 2))

      activeRequests -= 1

      const packageName = decodeURIComponent(fetchInputToUrl(url).split('/').at(-1) ?? '')

      return new Response(JSON.stringify(packument(packageName, ['1.0.0'], '1.0.0')), { status: 200 })
    }
    const analyses = await Promise.all(Array.from({ length: 3 }, (_, analysisIndex) => {
      const dependencies = parsePackageJsonManifest(JSON.stringify({
        dependencies: Object.fromEntries(
          Array.from({ length: 12 }, (_, dependencyIndex) => [
            `demo-${analysisIndex}-${dependencyIndex}`, '^1.0.0'
          ])
        )
      })).dependencies

      return analyzeDependencies(dependencies, {
        registryClient: new NpmRegistryClient({ fetch: fetcher })
      })
    }))

    expect(analyses.flat()).toHaveLength(36)
    expect(maximumActiveRequests).toBeLessThanOrEqual(8)
  })

  test('uses OSV severity to upgrade status to vulnerable', async () => {
    const dependency = firstDependency(`{
  "dependencies": {
    "demo": "^1.0.0"
  }
}`)
    const registryClient = new NpmRegistryClient({ fetch: registryFetch })
    const [analysis] = await analyzeDependencies([dependency], {
      osvClient: new OsvClient({ fetch: osvFetch }),
      registryClient,
      vulnerabilities: true
    })

    expect(analysis?.status).toBe('vulnerable')
    expect(analysis?.vulnerability?.severity).toBe('high')
  })

  test('reusing single-package options cannot copy an advisory to a batch', async () => {
    const vulnerability: VulnerabilitySummary = { aliases: [], ids: ['OSV-demo'], severity: 'high', source: 'osv' }
    const options = {
      registryClient: new NpmRegistryClient({ fetch: registryFetch }),
      vulnerability,
      vulnerabilities: false
    }
    const first = firstDependency('{"dependencies":{"demo":"1.0.0"}}')
    const other = firstDependency('{"dependencies":{"other":"2.1.0"}}')

    expect((await analyzeDependency(first, options)).vulnerability).toBe(vulnerability)

    const batch = await analyzeDependencies([first, other], options)

    expect(batch.map(item => item.status)).toEqual(['outdated', 'up-to-date'])
    expect(batch.every(item => !item.vulnerability)).toBe(true)
    expect(options.vulnerability).toBe(vulnerability)
  })

  test('an absent tag keeps its diagnostic while OSV checks only verified public pins', async () => {
    const dependencies = { demo: 'next', stale: 'next', local: 'workspace:*', internal: 'next', hidden: 'next' }
    const manifest = parsePackageJsonManifest(JSON.stringify({ dependencies }))
    const osvClient = new OsvClient({ fetch: osvFetch })
    const query = vi.spyOn(osvClient, 'queryMany')
    const results = await analyzeDependencies(manifest.dependencies, {
      lockfile: {
        importer: '.',
        name: 'package-lock.json',
        text: JSON.stringify({
          lockfileVersion: 3,
          packages: {
            '': { dependencies: { ...dependencies, stale: 'latest' } },
            'node_modules/demo': { version: '1.0.0' },
            'node_modules/stale': { version: '1.0.0' },
            'node_modules/local': { version: '1.0.0' },
            'node_modules/internal': { version: '1.0.0' },
            'node_modules/hidden': { version: '1.0.0' }
          }
        })
      },
      lookupPolicy: name => {
        if (name === 'hidden') return 'skip'

        return name === 'internal' ? 'private' : 'allow'
      },
      osvClient,
      registryClient: new NpmRegistryClient({ fetch: registryFetch }),
      vulnerabilities: true
    })

    expect(query).toHaveBeenCalledExactlyOnceWith([{ name: 'demo', version: '1.0.0' }])
    expect(results[0]).toMatchObject({
      lockedVersion: '1.0.0',
      status: 'invalid',
      vulnerability: { severity: 'high' }
    })
    expect(results[0]?.message).toContain('"next" is not a valid semver range')
    expect(results[0]?.message).toContain('OSV reports high')
    expect(results[1]?.lockedVersion).toBeUndefined()
    expect(results[2]?.status).toBe('protocol')
    expect(results[3]?.privatePackage).toBe(true)
    expect(results[4]?.privatePackage).toBe(true)
  })

  test('a catalog edit during registry lookup cannot redirect an advisory query', async () => {
    const catalogSnapshot = createEmptyCatalogSnapshot()

    catalogSnapshot.default.set('demo', 'npm:package-a@1.0.0')

    const registryClient = new NpmRegistryClient({
      fetch: url => {
        catalogSnapshot.default.set('demo', 'npm:package-b@1.0.0')

        return registryFetch(url)
      }
    })
    const registry = vi.spyOn(registryClient, 'getPackage')
    const osvClient = new OsvClient({ fetch: osvFetch })
    const query = vi.spyOn(osvClient, 'queryMany')
    const dependency = firstDependency('{"dependencies":{"demo":"catalog:"}}')
    const [result] = await analyzeDependencies([dependency], {
      catalogSnapshot,
      lookupPolicy: name => name === 'package-b' ? 'skip' : 'allow',
      osvClient,
      registryClient,
      vulnerabilities: true
    })

    expect(registry).toHaveBeenCalledExactlyOnceWith('package-a')
    expect(query).toHaveBeenCalledExactlyOnceWith([{ name: 'package-a', version: '1.0.0' }])
    expect(result?.displaySpec).toBe('catalog: (npm:package-a@1.0.0)')
    expect(result?.vulnerability?.severity).toBe('high')
  })
})

test('project policy can veto a public advisory check even when enabled by the caller', async () => {
  const osv = new OsvClient()
  const query = vi.spyOn(osv, 'queryMany').mockResolvedValue(new Map())
  const manifest = parsePackageJsonManifest('{"dependencies":{"demo":"1.0.0"}}')

  const result = await analyzeDependencies(manifest.dependencies, {
    allowAdvisories: false,
    osvClient: osv,
    registryClient: new NpmRegistryClient({ fetch: registryFetch }),
    vulnerabilities: true
  })

  expect(result[0]?.targets.current).toBe('1.0.0')
  expect(query).not.toHaveBeenCalled()
})
