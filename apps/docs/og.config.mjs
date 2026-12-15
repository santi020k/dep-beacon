import { definePresetConfig } from '@santi020k/og/presets'

const pages = [
  ['/', 'home', 'Dep Beacon', 'Review npm updates and OSV alerts. Copy a brief for your agent.'],
  ['/docs', 'docs', 'Dep Beacon Docs', 'Understand status colors, update actions, catalogs, and settings.'],
  ['/docs/installation', 'install', 'Install Dep Beacon', 'Add dependency intelligence to VS Code and Zed.'],
  ['/docs/vscode-extension', 'extension', 'VS Code Extension', 'Review dependencies, choose updates, and copy agent briefs.'],
  ['/docs/zed-extension', 'zed-extension', 'Zed Extension', 'Review npm updates inline and plan changes with Zed Agent.'],
  ['/docs/pnpm-workspaces', 'pnpm-workspaces', 'Catalog-aware Signals', 'Resolve default and named catalogs before checking versions.'],
  ['/docs/security', 'security', 'Security Signals', 'Spot advisory risk in manifests with OSV security diagnostics.'],
  ['/docs/configuration', 'configuration', 'Configuration', 'Tune registry, prerelease, vulnerability, cache, and install behavior.']
]

export default definePresetConfig({
  outputDirectory: 'public/og',
  outputDirectories: { public: 'public' },
  routeManifest: { file: 'public/og/manifest.json', publicPath: '/og', publicPaths: { public: '/' }, cacheBust: true },
  clean: true,
  cache: { sources: ['../../packages/vscode-dep-beacon/resources/icon.svg', 'package.json', '../../pnpm-lock.yaml'] },
  cards: pages.map(([pathname, file, title, description]) => ({
    output: `${file}.png`,
    formats: ['svg'],
    ...(pathname === '/' ?
      {
        sources: ['../../assets/brand/signal.svg'],
        aliases: [{ directory: 'public', output: 'social-card.png' }],
        formatAliases: { svg: [{ directory: 'public', output: 'social-card.svg' }] }
      } :
      {}),
    route: { pathname, title, description, alt: `${title} social preview` },
    data: {
      title,
      description,
      ...(pathname === '/' ?
        { badge: 'Dependency intelligence', variant: 'product', image: '../../assets/brand/signal.svg' } :
        { badge: 'Documentation', variant: 'docs' })
    }
  })),
  preset: {
    brand: { name: 'Dep Beacon', domain: 'beacon.santi020k.com', logo: '../../packages/vscode-dep-beacon/resources/icon.svg' },
    theme: { background: '#0d1025', foreground: '#f7f8ff', muted: '#bdc4e2', panel: '#171b36', accent: '#7dfdec' }
  }
})
