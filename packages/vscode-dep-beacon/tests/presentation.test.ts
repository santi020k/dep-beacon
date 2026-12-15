import type { DependencyAnalysis } from '@santi020k/dep-beacon-core'

import { describe, expect, test } from 'vitest'

import { bulkUpdateSpec, resolvedUpdateActions, reviewSignal, updateActions } from '../src/presentation.js'

const baseAnalysis = (status: DependencyAnalysis['status']): DependencyAnalysis => {
  const targets = status === 'up-to-date' ?
    {
      current: '2.0.0',
      latest: '2.0.0'
    } :
    {
      current: '1.0.0',
      latest: '2.0.0',
      nextMajor: '2.0.0',
      nextMinor: '1.1.0',
      nextPatch: '1.0.1'
    }

  return {
    dependency: {
      id: 'dependencies:demo',
      manager: 'npm',
      nameRange: {
        end: 8,
        endPosition: { character: 8, line: 1 },
        start: 4,
        startPosition: { character: 4, line: 1 }
      },
      packageName: 'demo',
      path: ['dependencies', 'demo'],
      section: 'dependencies',
      source: 'package-json',
      spec: '^1.0.0',
      specRange: {
        end: 20,
        endPosition: { character: 20, line: 1 },
        start: 12,
        startPosition: { character: 12, line: 1 }
      }
    },
    displaySpec: '^1.0.0',
    exists: true,
    isLatestSatisfied: status === 'up-to-date',
    message: 'A newer version is available.',
    packageUrl: 'https://www.npmjs.com/package/demo',
    status,
    targets
  }
}

describe('presentation helpers', () => {
  test.each([
    ['up-to-date', 'Up to date', 'green'],
    ['outdated', 'Updates', 'yellow'],
    ['unavailable', 'Needs attention', 'yellow'],
    ['vulnerable', 'Security', 'orange'],
    ['invalid', 'Needs attention', 'red'],
    ['missing', 'Needs attention', 'red'],
    ['protocol', 'Managed', 'muted']
  ] as const)('groups and colors %s signals', (status, group, tone) => {
    expect(reviewSignal(baseAnalysis(status))).toMatchObject({ group, tone })
  })

  test('separates unresolved pnpm catalogs from managed protocols', () => {
    const analysis = baseAnalysis('protocol')

    analysis.dependency.spec = 'catalog:prod'
    analysis.displaySpec = 'catalog:prod'

    expect(reviewSignal(analysis)).toMatchObject({ group: 'Needs attention', label: 'Unresolved catalog' })

    analysis.displaySpec = 'catalog:prod (workspace:*)'

    expect(reviewSignal(analysis)).toMatchObject({ group: 'Managed' })
  })

  test.each([
    ['critical', 'red'],
    ['high', 'red'],
    ['medium', 'orange'],
    ['low', 'orange']
  ] as const)('marks %s risk with severity and color', (severity, tone) => {
    const analysis = baseAnalysis('vulnerable')

    analysis.vulnerability = { aliases: [], ids: ['GHSA-demo'], severity, source: 'osv' }

    expect(reviewSignal(analysis)).toMatchObject({ label: `Security · ${severity} risk`, tone })
  })

  test.each([
    ['up-to-date', undefined],
    ['up-to-date', '1.0.0'],
    ['outdated', undefined]
  ] as const)('prioritizes confirmed advisories over %s and lockfile %s', (status, lockedVersion) => {
    const analysis = baseAnalysis(status)

    if (lockedVersion) analysis.lockedVersion = lockedVersion

    analysis.vulnerability = { aliases: [], ids: ['OSV-demo'], severity: 'unknown', source: 'osv' }

    expect(reviewSignal(analysis)).toEqual({
      group: 'Security',
      icon: 'shield',
      label: 'Security · unknown risk',
      tone: 'orange'
    })
  })

  test('creates deduplicated update actions', () => {
    expect(updateActions(baseAnalysis('outdated')).map(action => action.kind)).toEqual(['patch', 'minor', 'major'])
  })

  test('creates compatible and latest bulk update specs', () => {
    const analysis = baseAnalysis('outdated')

    expect(bulkUpdateSpec(analysis, '^1.0.0', 'compatible')).toBe('^1.1.0')
    expect(bulkUpdateSpec(analysis, '~1.0.0', 'latest')).toBe('~2.0.0')
    expect(bulkUpdateSpec(baseAnalysis('up-to-date'), '^2.0.0', 'latest')).toBeUndefined()
  })

  test('resolves update actions with manifest target specs', () => {
    expect(resolvedUpdateActions(baseAnalysis('outdated')).map(action => ({
      kind: action.kind,
      targetSpec: action.targetSpec
    }))).toEqual([
      { kind: 'patch', targetSpec: '^1.0.1' },
      { kind: 'minor', targetSpec: '^1.1.0' },
      { kind: 'major', targetSpec: '^2.0.0' }
    ])
  })

  test('resolves catalog-backed update actions with the editable catalog spec', () => {
    const analysis = baseAnalysis('outdated')

    analysis.dependency.spec = 'catalog:'

    expect(resolvedUpdateActions(analysis)).toEqual([])
    expect(resolvedUpdateActions(analysis, '^1.0.0').map(action => ({
      kind: action.kind,
      targetSpec: action.targetSpec
    }))).toEqual([
      { kind: 'patch', targetSpec: '^1.0.1' },
      { kind: 'minor', targetSpec: '^1.1.0' },
      { kind: 'major', targetSpec: '^2.0.0' }
    ])
  })

  test('uses latest when it is distinct from patch, minor, and major targets', () => {
    const analysis = baseAnalysis('outdated')

    analysis.targets = {
      current: '1.0.0',
      latest: '3.0.0',
      nextMajor: '2.0.0',
      nextMinor: '1.1.0',
      nextPatch: '1.0.1'
    }

    expect(updateActions(analysis)).toEqual([
      { kind: 'patch', title: 'Patch', version: '1.0.1' },
      { kind: 'minor', title: 'Minor', version: '1.1.0' },
      { kind: 'major', title: 'Major', version: '2.0.0' },
      { kind: 'latest', title: 'Latest', version: '3.0.0' }
    ])
  })

  test('offers latest when the current range accepts latest but the manifest can be synced', () => {
    const analysis = baseAnalysis('up-to-date')

    analysis.dependency.spec = '^19.0.0'
    analysis.targets = {
      current: '19.2.7',
      latest: '19.2.7'
    }

    expect(updateActions(analysis)).toEqual([
      { kind: 'latest', title: 'Latest', version: '19.2.7' }
    ])

    analysis.dependency.spec = '^19.2.7'

    expect(updateActions(analysis)).toEqual([])
  })

  test('skips empty, no-op, and duplicate update targets', () => {
    const analysis = baseAnalysis('outdated')

    analysis.targets = {
      current: '1.0.0',
      latest: '1.0.0',
      nextMajor: '2.0.0',
      nextMinor: '2.0.0'
    }

    expect(updateActions(analysis)).toEqual([
      { kind: 'minor', title: 'Minor', version: '2.0.0' }
    ])
  })

  test('does not suggest editing package.json catalog references directly', () => {
    const analysis = baseAnalysis('outdated')

    analysis.dependency.spec = 'catalog:'

    expect(updateActions(analysis)).toEqual([])
  })
})

test('keeps catalog npm aliases in VS Code update actions', () => {
  const analysis = baseAnalysis('outdated')
  const spec = 'npm:@scope/real@^1.0.0'

  expect(bulkUpdateSpec(analysis, spec, 'latest')).toBe('npm:@scope/real@^2.0.0')
  expect(resolvedUpdateActions(analysis, spec).find(action => action.version === '2.0.0')?.targetSpec).toBe('npm:@scope/real@^2.0.0')
})
