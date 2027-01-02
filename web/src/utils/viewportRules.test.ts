import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// On a phone the browser bar makes the static viewport taller than what is on screen, so a height of one screen is
// written with the dynamic unit (h-dvh, min-h-dvh, 90dvh): `h-screen` and `vh` leave the bottom of the page hidden.
const STATIC_HEIGHT = /(?<![\w-])(?:min-|max-)?h-screen(?![\w-])|\d(?:\.\d+)?vh(?![a-z])/

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return name.endsWith('.vue') ? [path] : []
  })
}

describe('viewport rules', () => {
  it('tells a static viewport height from a dynamic one', () => {
    for (const written of ['h-screen', 'min-h-screen', 'sm:max-h-screen', 'h-[92vh]', 'max-height: 33.5vh;']) expect(STATIC_HEIGHT.test(written), written).toBe(true)
    for (const written of ['h-dvh', 'min-h-dvh', 'h-[92dvh]', 'w-screen', 'h-screenshot']) expect(STATIC_HEIGHT.test(written), written).toBe(false)
  })

  it('writes a height of one screen with the dynamic viewport unit', () => {
    const root = join(__dirname, '..')
    const found = sources(root).filter((file) => STATIC_HEIGHT.test(readFileSync(file, 'utf8'))).map((file) => relative(root, file).replace(/\\/g, '/'))
    expect(found).toEqual([])
  })
})
