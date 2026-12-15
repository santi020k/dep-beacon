import { realpathSync } from 'node:fs'

import { BriefError, createWorkspaceReviewer } from './brief.js'

const sections = new Map([
  ['claude', 'mcpServers'],
  ['cursor', 'mcpServers'],
  ['vscode', 'servers'],
  ['zed', 'context_servers']
])

/** Print a mergeable snippet only. Never overwrite an editor or agent's existing config. */
export const createMcpConfig = (args: string[], cwd: string, script: string): string => {
  const [client, ...flags] = args
  const workspace = realpathSync(cwd)
  const serverArgs = ['--workspace', workspace, ...flags]

  // Reject invalid options before the user copies the configuration.
  createWorkspaceReviewer(serverArgs)

  const command = process.execPath
  const entry = { command, args: [realpathSync(script), '--mcp', ...serverArgs] }

  if (client === 'codex') {
    return [
      '[mcp_servers.dep-beacon]',
      `command = ${JSON.stringify(command)}`,
      `args = ${JSON.stringify(entry.args)}`
    ].join('\n')
  }

  const section = sections.get(client ?? '')

  if (!section) throw new BriefError('Choose an MCP client: codex, claude, cursor, vscode or zed.')

  const server = client === 'vscode' ? { type: 'stdio', ...entry } : entry

  return JSON.stringify({ [section]: { 'dep-beacon': server } }, null, 2)
}
