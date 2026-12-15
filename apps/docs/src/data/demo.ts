import {
  analyzeDependency,
  formatAgentBrief,
  formatDependencyHint,
  NpmRegistryClient,
  parseManifest
} from '@santi020k/dep-beacon-core'

// Fixed sample metadata keeps this build reproducible and never contacts npm or OSV.
const versions = new Map([
  ['react', ['18.2.0', '18.3.1', '19.1.0']],
  ['lodash', ['4.17.20', '4.17.21']],
  ['zod', ['3.23.8', '3.25.76', '4.0.0']],
  ['clsx', ['2.1.1']],
  ['express', ['4.21.2', '5.1.0']],
  ['typescript', ['5.7.2', '5.7.3', '5.8.3']],
  ['vitest', ['3.1.0', '3.2.4']]
])

const registryClient = new NpmRegistryClient({
  fetch: url => {
    const name = new URL(url).pathname.slice(1)
    const releases = versions.get(name)

    if (!releases) return Promise.resolve(new Response(null, { status: 404 }))

    return Promise.resolve(Response.json({
      'dist-tags': { latest: releases.at(-1) },
      name,
      versions: Object.fromEntries(releases.map(version => [version, {}]))
    }))
  }
})

const catalog = parseManifest('pnpm-workspace.yaml', [
  'catalog:',
  '  typescript: 5.7.2',
  '  vitest: ^3.1.0',
  '  express: ^4.21.2',
  '  clsx: ^2.1.1',
  '  lodash: 4.17.20'
].join('\n'))

const manifest = parseManifest('package.json', JSON.stringify({
  dependencies: {
    react: '^18.2.0',
    clsx: '^2.1.1',
    lodash: '4.17.20',
    zod: '^3.23.8',
    express: 'catalog:'
  }
}, null, 2))

const files = [
  { file: 'package.json', manifest },
  { file: 'pnpm-workspace.yaml', manifest: catalog }
]

export const demoFiles = await Promise.all(files.map(async ({ file, manifest }) => {
  const entries = await Promise.all(manifest.dependencies.map(async dependency => {
    const analysis = await analyzeDependency(dependency, {
      catalogSnapshot: catalog.catalogs,
      registryClient,
      vulnerability: dependency.packageName === 'lodash' ?
        { aliases: [], ids: ['GHSA-35jh-r3h4-6jhm'], severity: 'high', source: 'osv' } :
        undefined
    })

    return {
      ...analysis,
      brief: formatAgentBrief([analysis], file),
      hint: formatDependencyHint(analysis)
    }
  }))

  return { entries, file }
}))
