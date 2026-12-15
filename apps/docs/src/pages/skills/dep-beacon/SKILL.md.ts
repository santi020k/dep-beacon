import skill from '@santi020k/dep-beacon-lsp/skills/dep-beacon/SKILL.md?raw'

export const GET = () => new Response(skill, {
  headers: {
    'Content-Disposition': 'attachment; filename="SKILL.md"',
    'Content-Type': 'text/markdown; charset=utf-8'
  }
})
