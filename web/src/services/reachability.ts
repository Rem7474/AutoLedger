import { ref } from 'vue'

/** False once a request found no server at the other end, true again with the next answer. */
export const serverReachable = ref(true)
/** When the oldest saved data on screen was read from the server; null while the page shows the server's answers. */
export const savedDataAt = ref<number | null>(null)

export function reportReached() {
  serverReachable.value = true
  savedDataAt.value = null
}

export function reportUnreachable() {
  serverReachable.value = false
}

export function noteSavedData(savedAt: number) {
  savedDataAt.value = Math.min(savedDataAt.value ?? savedAt, savedAt)
}
