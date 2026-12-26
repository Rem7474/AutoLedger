<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { scrollToShow } from '@/utils/scrollToShow'

export interface TabItem {
  key: string
  label: string
  icon?: Component
  /** Tab with nothing in it: still reachable, but greyed out. */
  muted?: boolean
}

const props = withDefaults(defineProps<{ tabs: TabItem[]; modelValue: string; label?: string; idPrefix?: string }>(), {
  label: undefined,
  idPrefix: 'tab',
})
const emit = defineEmits<{ 'update:modelValue': [key: string] }>()

const scroller = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)

function updateEdges() {
  const el = scroller.value
  if (!el) return
  canScrollLeft.value = el.scrollLeft > 1
  canScrollRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}

// A page opened straight on its last tab, or a tab half hidden by the edge: the selected one is brought into view
function showSelected() {
  const el = scroller.value
  const button = el?.querySelector<HTMLElement>('[aria-selected="true"]')
  if (el && button) {
    el.scrollLeft = scrollToShow(
      { start: el.scrollLeft, size: el.clientWidth, content: el.scrollWidth },
      { start: button.offsetLeft, size: button.offsetWidth },
    )
  }
  updateEdges()
}

function select(key: string) {
  emit('update:modelValue', key)
}

async function onKeydown(event: KeyboardEvent) {
  const keys = props.tabs.map((t) => t.key)
  const index = keys.indexOf(props.modelValue)
  let next = -1
  if (event.key === 'ArrowRight') next = (index + 1) % keys.length
  else if (event.key === 'ArrowLeft') next = (index - 1 + keys.length) % keys.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = keys.length - 1
  if (next < 0) return
  event.preventDefault()
  select(keys[next])
  await nextTick()
  const button = scroller.value?.querySelector<HTMLElement>(`#${props.idPrefix}-${keys[next]}`)
  button?.focus()
}

watch([() => props.modelValue, () => props.tabs.map((tab) => tab.key).join()], showSelected, { flush: 'post' })

let observer: ResizeObserver | null = null
onMounted(() => {
  showSelected()
  if (typeof ResizeObserver !== 'undefined' && scroller.value) {
    observer = new ResizeObserver(showSelected)
    observer.observe(scroller.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="relative border-b border-slate-800">
    <div ref="scroller" class="relative flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" :aria-label="label" @scroll.passive="updateEdges">
      <button
        v-for="t in tabs"
        :id="`${idPrefix}-${t.key}`"
        :key="t.key"
        type="button"
        role="tab"
        :aria-selected="modelValue === t.key"
        :tabindex="modelValue === t.key ? 0 : -1"
        class="-mb-px flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:bg-slate-800/60 sm:px-4"
        :class="
          modelValue === t.key
            ? 'border-rose-500 text-white'
            : [t.muted ? 'text-slate-400' : 'text-slate-300', 'border-transparent hover:text-slate-200']
        "
        @click="select(t.key)"
        @keydown="onKeydown"
      >
        <component :is="t.icon" v-if="t.icon" class="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t.label }}</span>
      </button>
    </div>
    <div v-if="canScrollLeft" class="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-slate-950 to-transparent" aria-hidden="true" />
    <div v-if="canScrollRight" class="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-slate-950 to-transparent" aria-hidden="true" />
  </div>
</template>
