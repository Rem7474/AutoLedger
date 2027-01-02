<script setup lang="ts">
// Scrollable fields with a submit button pinned at the bottom of the sheet, within thumb reach. The Enter key of a
// touch keyboard reads "next" while another field follows, where it moves to that field, and "done" on the last one,
// where it submits. With a mouse, Enter submits from any field.
import { onMounted, onUpdated, ref } from 'vue'
import { nextFieldIndex } from '@/utils/formFields'

defineProps<{
  submitLabel: string
  saving?: boolean
  error?: string
}>()

defineEmits<{ submit: [] }>()

const TYPED = ['text', 'number', 'search', 'email', 'tel', 'url', 'password']
const form = ref<HTMLFormElement | null>(null)

function fields() {
  const elements: HTMLInputElement[] = form.value ? Array.from(form.value.querySelectorAll('input')) : []
  const described = elements.map((el) => ({ visible: el.getClientRects().length > 0, typed: TYPED.includes(el.type), disabled: el.disabled }))
  return { elements, described }
}

// Which field is last changes with the sections that open and close
function setKeyHints() {
  const { elements, described } = fields()
  elements.forEach((el, i) => {
    if (described[i].typed) el.setAttribute('enterkeyhint', nextFieldIndex(described, i) < 0 ? 'done' : 'next')
  })
}

function onEnter(event: KeyboardEvent) {
  if (!window.matchMedia('(pointer: coarse)').matches) return
  const { elements, described } = fields()
  const current = elements.indexOf(event.target as HTMLInputElement)
  if (event.isComposing || current < 0 || !described[current].typed) return
  const next = nextFieldIndex(described, current)
  if (next < 0) return
  event.preventDefault()
  elements[next].focus()
}

onMounted(setKeyHints)
onUpdated(setKeyHints)
</script>

<template>
  <form
    ref="form"
    class="flex min-h-0 flex-1 flex-col"
    novalidate
    @submit.prevent="$emit('submit')"
    @focusin="setKeyHints"
    @keydown.enter="onEnter"
  >
    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
      <slot />
    </div>
    <div class="shrink-0 space-y-2 border-t border-slate-800 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <p v-if="error" role="alert" class="rounded-lg border border-danger-500/30 bg-danger-500/10 px-3 py-2 text-xs text-danger-300">
        {{ error }}
      </p>
      <button
        type="submit"
        :disabled="saving"
        class="min-h-14 w-full rounded-xl bg-rose-600 text-base font-bold text-white shadow-lg shadow-rose-600/20 transition-colors hover:bg-rose-500 disabled:opacity-60"
      >
        {{ saving ? $t('quickadd.quickFormShell.saving') : submitLabel }}
      </button>
    </div>
  </form>
</template>
