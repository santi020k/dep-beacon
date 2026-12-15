import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

import {
  type AnalyzeManyOptions,
  type CatalogSnapshot,
  type DependencyAnalysis,
  formatVerification,
  isSupportedManifestPath,
  normalizeDependencySpec
} from '@santi020k/dep-beacon-core'

import * as vscode from 'vscode'

type Document = Pick<vscode.TextDocument, 'fileName' | 'uri'>

export const isSupportedDocument = ({ fileName, uri }: Document): boolean => (
  uri.scheme === 'file' && !uri.authority && !/^[\\/]{2}/u.test(fileName) && isSupportedManifestPath(fileName)
)

export const visibleManifests = <T extends Document>(
  editors: readonly { document: T }[], ...skip: ReadonlyMap<string, unknown>[]
): T[] => {
  const manifests = new Map<string, T>()

  for (const { document } of editors) {
    if (!isSupportedDocument(document)) continue

    const key = document.uri.toString()

    if (!skip.some(entries => entries.has(key))) manifests.set(key, document)
  }

  return [...manifests.values()]
}

export const workspaceRoot = (document: Document): string => (
  vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath ?? dirname(document.fileName)
)

const inside = (root: string, path: string): boolean => {
  const local = relative(root, path)

  return !isAbsolute(local) && local.split(sep)[0] !== '..'
}

// The nearest catalog owns a package. Never merge unrelated workspaces or follow a link outside the root.
export const nearestCatalog = (document: Document): string | undefined => {
  const root = workspaceRoot(document)
  let directory = dirname(document.fileName)

  try {
    while (inside(root, directory)) {
      for (const name of ['pnpm-workspace.yaml', 'pnpm-workspace.yml']) {
        const path = join(directory, name)
        const file = lstatSync(path, { throwIfNoEntry: false })

        if (file) return file.isFile() && inside(realpathSync(root), realpathSync(path)) ? path : undefined
      }

      if (directory === dirname(directory)) break

      directory = dirname(directory)
    }
  } catch {
    // An unreadable project catalog must not fall through to an unrelated parent catalog.
    return undefined
  }

  return undefined
}

const reviewKey = (document: Document): string => JSON.stringify([workspaceRoot(document), document.uri.toString()])

export type LookupPolicy = NonNullable<AnalyzeManyOptions['lookupPolicy']>

interface ReviewedDependency {
  analysis: DependencyAnalysis
  resolvedName: string
}

export class ReviewHistory {
  #clearedAt = 0
  readonly #reviews = new Map<string, { entries: readonly ReviewedDependency[], order: number }>()
  #sequence = 0

  get(document: Document): readonly ReviewedDependency[] | undefined {
    return this.#reviews.get(reviewKey(document))?.entries
  }

  remember(document: Document, analyses: readonly DependencyAnalysis[], catalog?: CatalogSnapshot): void {
    this.#record(reviewKey(document), ++this.#sequence, analyses, catalog)
  }

  #record(key: string, order: number, analyses: readonly DependencyAnalysis[], catalog?: CatalogSnapshot): void {
    // A comparison doesn't need every version ever published for each dependency.
    const entries = analyses.map(analysis => ({
      analysis: { ...analysis, registry: undefined },
      resolvedName: normalizeDependencySpec(analysis.dependency, catalog).packageName
    }))

    this.#reviews.set(key, { entries, order })
  }

  async rememberCopy(
    document: Document, snapshot: { analyses: readonly DependencyAnalysis[], catalogSnapshot: CatalogSnapshot },
    written: Promise<boolean>
  ): Promise<void> {
    const key = reviewKey(document)
    const order = ++this.#sequence

    if (!await written || reviewKey(document) !== key) return

    // Only a newer successful copy, explicit review or reset supersedes this request.
    if (order <= (this.#reviews.get(key)?.order ?? this.#clearedAt)) return

    this.#record(key, order, snapshot.analyses, snapshot.catalogSnapshot)
  }

  verification(document: Document, after: readonly DependencyAnalysis[], policy: LookupPolicy): string | undefined {
    const baseline = this.get(document)

    if (!baseline) return undefined

    // Removed entries and aliases no longer appear in the new manifest. Recheck their original names too.
    const before = baseline.map(({ analysis, resolvedName }) => (
      policy(analysis.dependency.packageName) === 'allow' && policy(resolvedName) === 'allow' ?
        analysis :
        { ...analysis, privatePackage: true }
    ))

    return formatVerification(before, after)
  }

  clear(): void {
    this.#clearedAt = this.#sequence

    this.#reviews.clear()
  }
}
