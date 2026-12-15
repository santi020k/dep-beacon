import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = resolve(root, 'apps/docs/public')
const resourcesDir = resolve(root, 'packages/vscode-dep-beacon/resources')
const brandDir = resolve(root, 'assets/brand')
const readmeDir = resolve(root, 'docs/assets/readme')
const iconPath = resolve(resourcesDir, 'icon.svg')

const [iconSource, letteringSource] = await Promise.all([
  readFile(iconPath, 'utf8'),
  readFile(resolve(brandDir, 'lettering.svg'), 'utf8')
])

/** @param {string} source */
const svgBody = source => /<svg[^>]*>(?<content>[\s\S]+)<\/svg>/u.exec(source)?.groups?.content
const iconContent = svgBody(iconSource)
const lettering = svgBody(letteringSource)
const symbolGroup = /<g data-beacon-symbol="true"[^>]*>(?<content>[\s\S]+)<\/g>/u.exec(iconSource)
const symbol = symbolGroup?.groups?.content?.trimEnd()

if (!iconContent || !lettering || !symbol) {
  throw new Error('Expected the icon and lettering SVGs and the data-beacon-symbol group.')
}

const themes = {
  dark: { background: '#10122b', ink: '#f7f8ff', muted: '#bdc4e2', wave: '#6066ff', dot: '#7dfdec' },
  light: { background: '#f2f4ff', ink: '#121430', muted: '#42466f', wave: '#5256ed', dot: '#008b85' }
}

/** @param {string} ink */
const lockup = ink => `
  <g transform="scale(1.375)">${iconContent}  </g>
  <g class="brand-name" transform="translate(113 20.5) scale(.89)" color="${ink}">${lettering}  </g>`

const brandLogo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 432 88" role="img" aria-label="Dep Beacon">
  <style>
    @media (prefers-color-scheme: dark) {
      .brand-name { color: ${themes.dark.ink}; }
    }
  </style>${lockup(themes.light.ink)}
</svg>
`

/** @param {string} color */
const toolbarIcon = color => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="5 5 54 54" width="16" height="16" role="img" aria-label="Dep Beacon">
  <g color="${color}" fill="currentColor">${symbol}
  </g>
</svg>
`

// Continue the two arcs of the icon at the same 12-unit interval.
const echoes = [32, 44, 56, 68, 80, 92, 104].map((radius, index) => {
  const start = 5 - index * 10

  return `    <path d="M${start} ${32 - radius}H31a${radius} ${radius} 0 0 1 0 ${radius * 2}H${start}" opacity="${(0.78 - index * 0.11).toFixed(2)}"/>`
}).join('\n')

const signal = `${symbol}
  <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="6.25">
${echoes}
  </g>`

const displayArt = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-23 -9 124 82" color="#fff" fill="${themes.dark.dot}" role="img" aria-label="Dep Beacon signal">
  <rect x="-23" y="-9" width="124" height="82" fill="#393cdf"/>${signal}
</svg>
`

/** @param {keyof typeof themes} theme */
const writeBanners = async theme => {
  const palette = themes[theme]

  const banner = (compact = false) => {
    const height = compact ? 220 : 360

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${height}" viewBox="0 0 1200 ${height}" role="img" aria-label="Dep Beacon — Every dependency. A clearer signal.">
  <rect width="1200" height="${height}" fill="${palette.background}"/>
  <g transform="${compact ? 'translate(836 20.4) scale(2.8)' : 'translate(808 36) scale(4.5)'}" fill="${palette.dot}" color="${palette.wave}">${signal}
  </g>
  <g transform="${compact ? 'translate(60 36) scale(1.04)' : 'translate(74 76) scale(1.4)'}">${lockup(palette.ink)}
  </g>
  <text x="${compact ? 61 : 75}" y="${compact ? 176 : 265}" font-family="Arial, sans-serif" font-size="${compact ? 30 : 32}" letter-spacing="-.6" fill="${palette.muted}">Every dependency. A clearer signal.</text>
</svg>
`
  }

  const workspace = banner(true)

  await Promise.all([
    writeFile(resolve(readmeDir, `hero-${theme}.svg`), banner()),
    writeFile(resolve(readmeDir, `workspace-${theme}.svg`), workspace),
    sharp(Buffer.from(workspace), { density: 144 }).png().toFile(resolve(readmeDir, `workspace-${theme}.png`))
  ])
}

await mkdir(resolve(publicDir, 'images'), { recursive: true })

await mkdir(readmeDir, { recursive: true })

await Promise.all([
  writeFile(resolve(publicDir, 'favicon.svg'), iconSource),
  writeFile(resolve(publicDir, 'logo.svg'), brandLogo),
  writeFile(resolve(resourcesDir, 'logo.svg'), brandLogo),
  writeFile(resolve(brandDir, 'signal.svg'), displayArt),
  writeBanners('dark'),
  writeBanners('light'),
  writeFile(resolve(resourcesDir, 'toolbar-icon-dark.svg'), toolbarIcon('#c5ced4')),
  writeFile(resolve(resourcesDir, 'toolbar-icon-light.svg'), toolbarIcon('#424c56')),
  sharp(iconPath).resize({ height: 256, width: 256 }).png().toFile(resolve(resourcesDir, 'icon.png')),
  copyFile(resolve(publicDir, 'usage-preview.png'), resolve(resourcesDir, 'usage-preview.png')),
  sharp(resolve(brandDir, 'beacon-backdrop.png'))
    .webp({ quality: 82 })
    .toFile(resolve(publicDir, 'images/beacon-backdrop.webp')),
])
