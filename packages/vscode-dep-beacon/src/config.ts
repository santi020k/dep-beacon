import * as vscode from 'vscode'

export type PackageManagerPreference = 'auto' | 'npm' | 'pnpm' | 'yarn'

const DEFAULT_DOCS_URL = 'https://beacon.santi020k.com'
const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org'
const envValue = (name: string, fallback: string): string => process.env[name]?.trim() || fallback

const configuredString = (config: vscode.WorkspaceConfiguration, key: string): string | undefined => {
  const inspection = config.inspect<string>(key)
  const value = inspection?.workspaceFolderValue ?? inspection?.workspaceValue ?? inspection?.globalValue

  return value?.trim() || undefined
}

const registrySettings = (config: vscode.WorkspaceConfiguration) => {
  const setting = config.inspect<string>('registryUrl')
  const userRegistry = setting?.globalValue?.trim() || envValue('DEP_BEACON_REGISTRY_URL', DEFAULT_REGISTRY_URL)

  // Never let a workspace redirect packages away from a user's private registry.
  if (userRegistry !== DEFAULT_REGISTRY_URL) return { registryUrl: userRegistry, skipLookups: false }

  const registryUrl = configuredString(config, 'registryUrl') ?? userRegistry

  return { registryUrl, skipLookups: !vscode.workspace.isTrusted && registryUrl !== DEFAULT_REGISTRY_URL }
}

const privatePackages = (config: vscode.WorkspaceConfiguration): string[] => {
  const setting = config.inspect<unknown>('privatePackages')
  const names = new Set<string>()

  // VS Code normally replaces arrays at each scope. Privacy exclusions must accumulate.
  for (const value of [setting?.globalValue, setting?.workspaceValue, setting?.workspaceFolderValue]) {
    if (!Array.isArray(value)) continue

    for (const name of value) {
      if (typeof name === 'string' && name.trim()) names.add(name.trim())
    }
  }

  return [...names]
}

export interface DepBeaconConfig {
  cacheTtlMinutes: number
  checkVulnerabilities: boolean
  docsUrl: string
  enable: boolean
  includePrerelease: boolean
  packageManager: PackageManagerPreference
  privatePackages: string[]
  registryUrl: string
  runInstallOnSave: boolean
  showInlineStatus: boolean
  skipLookups: boolean
}

export const getDepBeaconConfig = (resource?: vscode.Uri): DepBeaconConfig => {
  const config = vscode.workspace.getConfiguration('depBeacon', resource)

  return {
    ...registrySettings(config),
    cacheTtlMinutes: config.get('cacheTtlMinutes', 15),
    checkVulnerabilities: config.inspect<boolean>('checkVulnerabilities')?.globalValue !== false &&
      config.get('checkVulnerabilities', true),
    docsUrl: configuredString(config, 'docsUrl') ?? envValue('DEP_BEACON_DOCS_URL', DEFAULT_DOCS_URL),
    enable: config.get('enable', true),
    includePrerelease: config.get('includePrerelease', false),
    packageManager: config.get<PackageManagerPreference>('packageManager', 'auto'),
    privatePackages: privatePackages(config),
    runInstallOnSave: config.get('runInstallOnSave', false),
    showInlineStatus: config.get('showInlineStatus', true)
  }
}
