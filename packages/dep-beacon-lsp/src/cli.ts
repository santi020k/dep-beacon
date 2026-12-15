import { BriefError, createBrief, help } from './brief.js'

declare const DEP_BEACON_VERSION: string

const [command, ...args] = process.argv.slice(2)

const reportFailure = (error: unknown): void => {
  const message = error instanceof BriefError ? error.message : 'Could not complete this dependency review.'

  process.stderr.write(`Dep Beacon: ${message}\n`)

  process.exitCode = 1
}

if (command === '--help' || command === '-h' || args.includes('--help')) {
  process.stdout.write(`${help}\n`)
} else if (command === '--mcp') {
  void import('./mcp.js').then(({ startMcpServer }) => startMcpServer(args, DEP_BEACON_VERSION)).catch(reportFailure)
} else if (command === '--mcp-config') {
  void import('./mcp-config.js').then(({ createMcpConfig }) => {
    const config = createMcpConfig(args, process.cwd(), __filename)

    return process.stdout.write(`${config}\n`)
  }).catch(reportFailure)
} else if (command === '--brief' || command === '--plan') {
  createBrief(args, process.cwd(), command === '--plan' ? 'plan' : 'review')
    .then(brief => process.stdout.write(`${brief}\n`))
    .catch(reportFailure)
} else {
  void import('./server.js')
}
