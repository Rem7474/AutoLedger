import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// A feature does not get an accent hue of its own: a cost's hue is its theme (`text-theme-*`, utils/themes.ts), anything
// else is slate. Green, amber and red are statuses, rose is the brand.
const FORBIDDEN = /\b(?:[a-z-]+:)*(?:text|bg|border|ring|from|to|via|stroke|fill|shadow|divide|outline|placeholder|accent|caret)-(?:violet|indigo|cyan|teal|blue|pink|purple|fuchsia|orange|lime|yellow)-\d{2,3}/g
const RAW_STATE = /\b(?:[a-z-]+:)*(?:text|bg|border|ring|from|to|via|stroke|fill|shadow|divide|outline|placeholder|accent|caret)-(?:amber|emerald|red|sky)-\d{2,3}/
const FOUNDATIONS = ['components/StatusLabel.vue', 'components/CountBadge.vue', 'components/SegmentedControl.vue']

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(vue|ts)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

const relPath = (root: string, file: string) => relative(root, file).replace(/\\/g, '/')

describe('colour rules', () => {
  it('holds the shared state components to the status tokens', () => {
    const root = join(__dirname, '..')
    for (const rel of FOUNDATIONS) {
      expect(readFileSync(join(root, rel), 'utf8')).not.toMatch(RAW_STATE)
    }
    expect(readFileSync(join(root, 'assets/main.css'), 'utf8')).toMatch(/--color-critical-400:\s*var\(--color-red-500\)/)
  })

  it('uses no raw accent hue: the colour of a cost is a theme token', () => {
    const root = join(__dirname, '..')
    const found: string[] = []
    for (const file of sources(root)) {
      const rel = relPath(root, file)
      const hits = readFileSync(file, 'utf8').match(FORBIDDEN)
      if (hits) found.push(`${rel}: ${[...new Set(hits)].join(' ')}`)
    }
    expect(found).toEqual([])
  })

  // The primary action is rose in every dialog; a solid green button reads as a status, not as the main action.
  it('keeps solid green fills for the confirmation dialog of a success', () => {
    const root = join(__dirname, '..')
    const found: string[] = []
    for (const file of sources(root)) {
      const rel = relPath(root, file)
      if (rel === 'components/ConfirmModal.vue') continue
      if (/<button[^>]*\bbg-success-[56]00\b(?!\/)/.test(readFileSync(file, 'utf8'))) found.push(rel)
    }
    expect(found).toEqual([])
  })

  // Sky is the colour of energy: a link is recognised by its underline or its chevron, not by a blue.
  it('does not colour a link sky', () => {
    const root = join(__dirname, '..')
    const found: string[] = []
    for (const file of sources(root)) {
      const hits = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /<(?:a|router-link|RouterLink)\b/.test(line) && /text-(?:sky|info)-[34]00/.test(line))
      if (hits.length) found.push(relPath(root, file))
    }
    expect(found).toEqual([])
  })

  // One figure per screen is read first, in the hero colour (rose-400); a file that sets two of them has two such figures.
  it('uses the hero colour once per file, and the token names the brand rose', () => {
    const root = join(__dirname, '..')
    const found: string[] = []
    for (const file of sources(root)) {
      const hits = readFileSync(file, 'utf8').match(/\btext-hero\b|\btone="hero"/g) ?? []
      if (hits.length > 1) found.push(`${relPath(root, file)}: ${hits.length}`)
    }
    expect(found).toEqual([])
    expect(readFileSync(join(root, 'assets/main.css'), 'utf8')).toMatch(/--color-hero:\s*var\(--color-rose-400\)/)
  })
})
