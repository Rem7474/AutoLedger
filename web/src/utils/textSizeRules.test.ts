import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Nothing is written below 12 px, whether by a utility, a stylesheet or a chart option. The count of a badge is the
// exception: two digits in a 20 px disc.
const EXCEPTIONS = ['components/CountBadge.vue']
const MIN_PX = 12

function tooSmall(source: string): string[] {
  const found: string[] = []
  const sizes = /(?:text-\[|font-size:\s*)(\d*\.?\d+)(px|rem)|\bfont:\s*\{[^}]*?\bsize:\s*(\d*\.?\d+)/g
  for (const [match, value, unit, chart] of source.matchAll(sizes)) {
    const px = chart !== undefined ? Number(chart) : Number(value) * (unit === 'rem' ? 16 : 1)
    if (px < MIN_PX) found.push(match)
  }
  return found
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(vue|ts|css)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}

describe('text size rules', () => {
  it('recognises a size below the floor in a class, a stylesheet and a chart option', () => {
    expect(tooSmall('class="text-[9px] text-[0.65rem]"')).toHaveLength(2)
    expect(tooSmall('font-size: 0.6875rem; labels: { font: { size: 11 } }')).toHaveLength(2)
    expect(tooSmall('class="text-xs text-[12px]" font-size: 0.75rem; font: { size: 12 }')).toEqual([])
  })

  it('writes no text below 12 px', () => {
    const root = join(__dirname, '..')
    const found = sources(root)
      .map((file) => [relative(root, file).replace(/\\/g, '/'), tooSmall(readFileSync(file, 'utf8'))] as const)
      .filter(([file, sizes]) => sizes.length > 0 && !EXCEPTIONS.includes(file))
    expect(found).toEqual([])
  })
})
