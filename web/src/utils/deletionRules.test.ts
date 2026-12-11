import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(vue|ts)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}

describe('deletion rules', () => {
  // A record deletes from the quiet red text button at the bottom of its detail (`DetailDeleteButton`) or, for a row that
  // opens no detail, from `RowDeleteButton`. A bare trash icon never sits in the header actions of a modal or panel.
  it('keeps a trash icon out of the header actions of a modal', () => {
    const root = join(__dirname, '..')
    const offenders = sources(root)
      .filter((file) => file.endsWith('.vue'))
      .filter((file) => [...readFileSync(file, 'utf8').matchAll(/<template #actions>([\s\S]*?)<\/template>/g)].some((m) => /Trash2/.test(m[1])))
      .map((file) => relative(root, file).replace(/\\/g, '/'))
    expect(offenders).toEqual([])
  })

  // The rows of a list without a detail delete through the shared icon button, in one tone.
  it('deletes the rows without a detail through RowDeleteButton', () => {
    const root = join(__dirname, '..')
    for (const rel of ['components/expenses/ChargingPlacesModal.vue']) {
      const source = readFileSync(join(root, rel), 'utf8')
      expect(source, rel).toMatch(/<RowDeleteButton\b/)
      expect(source, rel).not.toMatch(/\bTrash2\b/)
    }
  })

  // A deletion with no question goes through Undo: the server call lives in the `remove` callback of
  // `deleteRowsWithUndo`, never awaited at the click.
  it('deletes the readings, rates, templates and import profiles with Undo', () => {
    const root = join(__dirname, '..')
    for (const rel of ['components/dashboard/BatteryHealthCard.vue', 'components/MileageRatesEditor.vue', 'components/expenses/ReminderTemplatesBar.vue', 'components/CSVImportModal.vue']) {
      const source = readFileSync(join(root, rel), 'utf8')
      expect(source, rel).toMatch(/deleteRowsWithUndo\(/)
      expect(source, rel).toMatch(/<RowDeleteButton\b/)
      expect(source, rel).not.toMatch(/await\s+api\.delete(?:BatteryReading|MileageRate|ReminderTemplate|ImportProfile)\b/)
    }
  })
})
