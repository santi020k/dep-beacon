import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      include: ['src/brief.ts', 'src/mcp.ts', 'src/mcp-config.ts', 'src/presentation.ts'],
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      thresholds: {
        branches: 90,
        functions: 90,
        lines: 90,
        statements: 90
      }
    },
    include: ['tests/**/*.test.ts']
  }
})
