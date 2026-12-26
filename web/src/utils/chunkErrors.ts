const MESSAGES = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i

/** Whether an error is a file of the page that could not be fetched, as after a deployment that replaced the build. */
export function isChunkLoadError(error: unknown): boolean {
  return MESSAGES.test(String((error as Error)?.message ?? error))
}
