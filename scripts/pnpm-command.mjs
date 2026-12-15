import { isAbsolute } from 'node:path'

// npm_execpath can point to a JavaScript entry point or a standalone pnpm binary.
export const pnpmCommand = (executable, args) => {
  if (!executable || !isAbsolute(executable)) throw new Error('Expected an absolute path to pnpm')

  return /\.[cm]?js$/iu.test(executable) ? [process.execPath, [executable, ...args]] : [executable, args]
}
