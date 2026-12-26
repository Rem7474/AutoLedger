import { describe, expect, it } from 'vitest'
import { isChunkLoadError } from './chunkErrors'

describe('isChunkLoadError', () => {
  it('recognises the message of each browser, and a missing stylesheet', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/A.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://x/assets/A.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/A.css'))).toBe(true)
  })

  it('leaves the other errors alone', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of null'))).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
    expect(isChunkLoadError('aborted')).toBe(false)
  })
})
