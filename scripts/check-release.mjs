import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const majorOf = version => typeof version === 'string' &&
  /^(0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.exec(version)?.[1]

const plannedVersions = plan => {
  const versions = new Map()

  if (plan === undefined) return versions

  if (!Array.isArray(plan?.releases)) throw new Error('Expected a Changesets release plan with a releases array.')

  for (const release of plan.releases) {
    const { name, newVersion } = release ?? {}

    if (!name || typeof name !== 'string' || !majorOf(newVersion) || versions.has(name)) {
      throw new Error('Expected a unique package name and newVersion in each Changesets release.')
    }

    versions.set(name, newVersion)
  }

  return versions
}

const readWorkspace = (root, path, planned) => {
  const { name, version } = JSON.parse(readFileSync(join(root, path), 'utf8'))

  if (!name || typeof name !== 'string' || !majorOf(version)) {
    throw new Error(`${path} needs a package name and a version in X.Y.Z format.`)
  }

  const projected = planned.get(name) ?? version

  return { directory: dirname(path), version, projected, major: majorOf(projected) }
}

const checkAdapter = (root, version) => {
  const directory = join(root, 'extensions/dep-beacon-lsp')
  const manifest = /^version = "([^"]+)"$/mu
  const lock = /\[\[package\]\]\r?\nname = "dep-beacon-lsp"\r?\nversion = "([^"]+)"$/mu

  for (const [file, pattern] of [['extension.toml', manifest], ['Cargo.toml', manifest], ['Cargo.lock', lock]]) {
    const text = readFileSync(join(directory, file), 'utf8')

    if (pattern.exec(text)?.[1] !== version) throw new Error(`${file} must match dep-beacon-lsp ${version}.`)
  }
}

const checkChangelogs = (root, workspaces) => {
  for (const { directory, version } of workspaces) {
    if (dirname(directory) !== 'packages') continue

    const changelog = readFileSync(join(root, directory, 'CHANGELOG.md'), 'utf8')

    if (!changelog.split(/\r?\n/u).includes(`## ${version}`)) {
      throw new Error(`${directory} needs a changelog entry for ${version}.`)
    }
  }
}

const majorFromBranch = branch => {
  if (branch === undefined) return undefined

  const major = majorOf(/^release\/v(.+)$/u.exec(branch)?.[1])

  if (!major) throw new Error('Run this check on a release/vX.Y.Z branch.')

  return major
}

export const checkRelease = (root, { branch, plan } = {}) => {
  // Only product workspaces share a major. The private tooling root has its own version.
  const releaseMajor = majorFromBranch(branch)
  const planned = plannedVersions(plan)
  const files = globSync(['packages/*/package.json', 'apps/*/package.json'], { cwd: root })
  const workspaces = files.map(path => readWorkspace(root, path, planned))
  const expected = releaseMajor || workspaces[0]?.major

  if (workspaces.some(workspace => workspace.major !== expected)) {
    const versions = workspaces.map(item => `${item.directory}@${item.projected}`).join(', ')
    const requirement = releaseMajor ? `major ${releaseMajor} for ${branch}` : 'one shared major'

    throw new Error(`All packages and apps must use ${requirement}. Found ${versions}.`)
  }

  const server = workspaces.find(item => item.directory === join('packages', 'dep-beacon-lsp'))

  if (!server) throw new Error('Missing dep-beacon-lsp package manifest.')

  // The adapter is synchronized after Changesets applies the plan.
  checkAdapter(root, server.version)

  if (releaseMajor) checkChangelogs(root, workspaces)

  return expected
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { 'check-majors': { type: 'boolean' }, 'check-plan': { type: 'string' } } })
  const root = resolve(import.meta.dirname, '..')
  const path = values['check-plan']

  if (values['check-majors'] && path !== undefined) throw new Error('Choose --check-majors or --check-plan.')

  const plan = path === undefined ? undefined : JSON.parse(readFileSync(path, 'utf8'))

  const branch = values['check-majors'] || plan !== undefined ?
    undefined :
    process.env.RELEASE_BRANCH ?? execFileSync('git', ['branch', '--show-current'], {
      cwd: root, encoding: 'utf8'
    }).trim()

  const major = checkRelease(root, { branch, plan })

  process.stdout.write(`${plan ? 'Projected' : 'Current'} package and app versions share major ${major}.\n`)
}
