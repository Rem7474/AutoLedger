export interface FormField {
  /** Rendered on screen: a field of a closed section is not. */
  visible: boolean
  /** Filled from the keyboard, unlike a checkbox, a file or a date picker. */
  typed: boolean
  disabled?: boolean
}

/** The field the "next" key of the keyboard goes to, or -1 when the current one is the last. */
export function nextFieldIndex(fields: FormField[], current: number): number {
  return fields.findIndex((field, i) => i > current && field.visible && field.typed && !field.disabled)
}
