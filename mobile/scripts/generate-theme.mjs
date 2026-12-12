import { readFile, writeFile } from 'node:fs/promises'

const css = (await readFile(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8'))
  .replace(/\/\*[\s\S]*?\*\//g, '')
const blocks = [...css.matchAll(/\{([^{}]+)\}/g)].map(([, block]) =>
  Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()])),
)
const number = name => {
  const value = blocks[0][name]
  if (!/^[\d.]+(?:px|ms)$/.test(value)) throw new Error('Token numérico inválido: ' + name)
  return parseFloat(value)
}
const camel = name => name.replace(/-([a-z0-9])/g, (_, next) => next.toUpperCase())
const colorTokens = [
  'bg', 'surface', 'surface2', 'border', 'border-subtle', 'text', 'muted', 'muted-dim',
  'on-accent', 'accent', 'accent-light', 'accent-text', 'amber', 'red', 'red-text',
  'g0', 'g1', 'g2', 'g3', 'g4', 'cell-stroke', 'overlay-bg', 'btn-bg', 'btn-bg-hover',
  'btn-border', 'btn-primary-bg', 'btn-primary-border', 'btn-primary-text', 'btn-ai-bg',
  'btn-ai-border', 'btn-ai-text', 'btn-danger-bg', 'btn-danger-border', 'btn-on-bg',
  'glass-header-border', 'tabbar-bg', 'tabbar-border', 'tabbar-icon-idle', 'lens-bg',
  'lens-border', 'lens-bg-press', 'ai-orb-border',
]
function palette(block, light) {
  const values = { ...blocks[0], ...block }
  return {
    ...Object.fromEntries(colorTokens.map(key => [camel(key), values[key]])),
    orbStops: [...values['ai-orb-bg'].matchAll(/(rgba\([^)]*\)) (\d+)%/g)]
      .map(([, color, percent]) => ({ color, offset: Number(percent) / 100 })),
    light,
  }
}
const values = {
  themes: Object.fromEntries(['Obsidian', 'Editorial', 'Quartzo'].map((name, index) =>
    [name, palette(blocks[index], index > 0)],
  )),
  space: Object.fromEntries([1, 2, 3, 4, 6, 8].map(step => [step, number('space-' + step)])),
  radius: Object.fromEntries(['sm', 'md', 'lg', 'pill'].map(key => [key, number('radius-' + key)])),
  content: Object.fromEntries(['reading', 'settings', 'dashboard', 'workspace', 'dialog']
    .map(key => [key, number('content-' + key)])),
  motion: {
    fast: number('motion-fast'),
    standard: number('motion-standard'),
    ease: blocks[0]['motion-ease'].match(/[\d.]+/g).map(Number),
  },
  control: {
    touchTarget: number('touch-target'), iconSize: number('icon-size'),
    tabBarHeight: number('tabbar-h'), orbSize: number('orb-size'),
    focusRing: parseFloat(blocks[0]['focus-ring']),
  },
  fontSize: { small: number('font-small'), control: number('font-control') },
}
const output = new URL('../src/theme.ts', import.meta.url)
const marker = '// End generated tokens'
const previous = await readFile(output, 'utf8')
const boundary = previous.indexOf(marker)
if (boundary < 0) throw new Error('Marcador dos tokens ausente em theme.ts')
const generated = Object.entries(values)
  .map(([name, value]) => 'export const ' + name + ' = ' + JSON.stringify(value, null, 2) + ' as const')
  .join('\n\n')
await writeFile(output, '// Generated from src/styles/tokens.css by mobile/scripts/generate-theme.mjs\n' +
  generated + '\n\n' + previous.slice(boundary))
