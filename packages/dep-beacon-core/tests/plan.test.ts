import { describe, expect, test } from 'vitest'

import {
  type DependencyAnalysis,
  formatAgentBrief,
  formatUpdatePlan,
  formatVerification,
  parsePackageJsonManifest
} from '../src/index.js'

const entry = (
  name: string,
  spec = '1.0.0',
  extra: Partial<DependencyAnalysis> = {},
  section = 'dependencies'
): DependencyAnalysis => {
  const [dependency] = parsePackageJsonManifest(JSON.stringify({ [section]: { [name]: spec } })).dependencies

  if (!dependency) throw new Error('Test fixture expected a dependency.')

  return {
    dependency,
    displaySpec: spec,
    exists: true,
    isLatestSatisfied: false,
    message: 'Registry error for /private/source',
    packageUrl: 'https://invalid.example',
    status: 'outdated',
    targets: { current: '1.0.0', latest: '2.0.0', nextMajor: '2.0.0' },
    ...extra
  }
}

const affected = entry('affected', '^1.0.0', {
  lockedVersion: '1.0.0',
  status: 'vulnerable',
  vulnerability: {
    aliases: ['internal-alias'],
    ids: ['GHSA-demo', 'malformed\ncommand'],
    severity: 'high',
    source: 'osv'
  }
})

describe('dependency update plans', () => {
  test('uses one group per package with the smallest available upgrade first', () => {
    const entries = [
      entry('breaking'),
      entry('feature', '1.0.0', { targets: { current: '1.0.0', latest: '2.0.0', nextMinor: '1.1.0' } }),
      entry('patch', '1.0.0', { targets: { current: '1.0.0', latest: '2.0.0', nextPatch: '1.0.1' } }),
      entry('refresh', '^1.0.0', {
        isLatestSatisfied: true,
        lockedVersion: '1.0.0',
        status: 'up-to-date',
        targets: { current: '1.1.0', latest: '1.1.0' }
      }),
      entry('catalog', 'catalog:web', { status: 'protocol', targets: {} }),
      affected
    ]

    for (const plan of [formatUpdatePlan(entries), formatAgentBrief(entries, 'package.json')]) {
      expect(plan.match(/^- \w+/gmu)).toEqual(['- affected', '- catalog', '- refresh', '- patch', '- feature', '- breaking'])
      expect(plan).toContain('Security review')
      expect(plan).toContain('OSV high severity · GHSA-demo')
      expect(plan).toContain('Lockfile refresh')
      expect(plan).toContain('locked 1.0.0 · resolves 1.1.0')
      expect(plan).toContain('Patch updates')
      expect(plan).toContain('Minor updates')
      expect(plan).toContain('Major updates')
      expect(plan).not.toMatch(/command|private|internal-alias|https:/u)
    }

    expect(entries[0]?.dependency.packageName).toBe('breaking')
  })

  test('keeps range changes separate from lockfile refreshes and flags broad ranges', () => {
    const lock = { lockedVersion: '1.0.0', targets: { current: '1.3.0', latest: '2.0.0' } }
    const update = entry('demo', '^1.0.0', lock)
    const broad = entry('wide', '*', { ...lock, targets: { current: '3.0.0', latest: '3.0.0' } })

    for (const plan of [formatUpdatePlan([update, broad]), formatAgentBrief([update, broad], 'package.json')]) {
      expect(plan).toContain('Lockfile refresh · update only the lockfile to the version marked “resolves”')
      expect(plan).toContain('Keep the declared ranges.')
      expect(plan).toContain('No security fix established. Compatibility is unverified.')
      expect(plan).toContain('Check the lockfile diff and run project tests.')
      expect(plan).toContain('locked 1.0.0 · resolves 1.3.0')
      expect(plan).toContain('major upgrade within range')
      expect(plan).not.toContain('2.0.0')
    }
  })

  test('avoids automatic downgrade recommendations or reprinting unsafe metadata', () => {
    const plan = formatUpdatePlan([
      entry('wrong\ntitle', 'https://secret@host.example', {
        targets: { current: '2.0.0', latest: '1.0.0' }
      }),
      entry('offline', '^1.2.0', { status: 'unavailable', targets: {} })
    ])

    expect(plan).toContain('Needs investigation')
    expect(plan).toContain('[name omitted]')
    expect(plan).not.toMatch(/wrong|secret|example|private|1\.0\.0|Major updates/u)
    expect(formatUpdatePlan([])).toContain('No actionable updates')
  })
})

describe('verification against earlier review data', () => {
  test('separates declarations from lock-only changes, downgrades, additions and removals', () => {
    const before = [
      entry('declared'),
      entry('locked', '^1.0.0', { lockedVersion: '1.0.0' }),
      entry('downgraded', '^1.0.0', { lockedVersion: '1.2.0' }),
      entry('removed'),
      entry('lost', '^1.0.0', { lockedVersion: '1.0.0' })
    ]
    const after = [
      entry('declared', '2.0.0'),
      entry('locked', '^1.0.0', { lockedVersion: '1.1.0' }),
      entry('downgraded', '^1.0.0', { lockedVersion: '1.0.1' }),
      entry('lost', '^1.0.0'),
      affected
    ]
    const result = formatVerification(before, after)

    expect(result).toContain('declared 1.0.0 → 2.0.0 · no confirmed lockfile change')
    expect(result).toContain('locked 1.0.0 → 1.1.0 (minor)')
    expect(result).toContain('It did not run tests.')
    expect(result).toContain('Pending checks · run project tests, check compatibility')
    expect(result).toContain('locked 1.2.0 → 1.0.1 (downgrade)')
    expect(result).toContain('locked 1.0.0 → unverified')
    expect(result).toContain('Removed removed')
    expect(result).toContain('Added affected')
    expect(result).toContain('OSV high severity · GHSA-demo')
    expect(result).not.toMatch(/command|internal-alias|private|https:/u)
  })

  test('detects catalog source edits and avoids presenting registry drift or offset changes as manifest edits', () => {
    const before = entry('ui', 'catalog:web', { displaySpec: 'catalog:web (^1.0.0)' })
    const changed = { ...before, displaySpec: 'catalog:web (^2.0.0)' }
    const shifted = { ...before, dependency: { ...before.dependency, id: 'moved' }, targets: { current: '1.1.0' } }

    expect(formatVerification([before], [changed])).toContain('catalog:web (^1.0.0) → catalog:web (^2.0.0)')
    expect(formatVerification([before], [shifted])).toContain('No visible declaration or locked version changes.')
  })

  test('reports remaining updates and asks to recheck old advisories even when a range is now current', () => {
    const report = formatVerification([affected, entry('pending')], [
      entry('affected', '2.0.0', { isLatestSatisfied: true, status: 'up-to-date' }), entry('pending')
    ])

    expect(report).toContain('Now up to date in the registry')
    expect(report).toContain('recheck previous OSV high severity · GHSA-demo · fix unconfirmed')
    expect(report).toContain('pending (dependencies) · outdated')
    expect(report).not.toContain('malformed')
  })

  test('excludes private names across both snapshots, aliases and moved declarations', () => {
    const privateEntry = entry('@org/secret', '1.0.0', { privatePackage: true })
    const publicEntry = entry('demo')
    const alias = entry('tools', 'npm:@org/secret@2.0.0')
    const moved = entry('@org/secret', '2.0.0', {}, 'devDependencies')
    const fromCatalog = entry('workspace', 'catalog:', { displaySpec: 'catalog: (npm:@org/secret@^1.0.0)' })
    const items = [privateEntry, publicEntry, alias, moved, fromCatalog]

    for (const report of [
      formatUpdatePlan(items),
      formatAgentBrief(items, 'package.json'),
      formatVerification([privateEntry], [publicEntry, moved, alias, fromCatalog]),
      formatVerification([moved, alias, fromCatalog], [privateEntry, publicEntry])
    ]) {
      expect(report).toContain('4 private dependencies omitted')
      expect(report).toContain('demo')
      expect(report).not.toMatch(/secret|tools|workspace/u)
    }

    expect(formatAgentBrief([privateEntry], 'package.json')).toBe('1 private dependency omitted.')
  })
})
