<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { CalendarDays, ChevronLeft, ChevronRight } from '@/icons'
import PeriodSheet from '@/components/period/PeriodSheet.vue'
import { useQuickAddFab } from '@/composables/useQuickAddFab'
import { initialScrollHide, stepScrollHide } from '@/utils/scrollHide'
import type { Period } from '@/utils/period'

// The period of a page: its label opens the sheet, the arrows go to the neighbouring period. On a phone the bar sits
// just above the tab bar, beside the floating "+" when there is one, and gives way while the page is read downwards (the
// "+" stays); from `md` it is part of the page. A selection hides the "+": the bar stays level and takes the full width.
defineProps<{ period?: Period; label: string; rounded?: boolean; canPrevious: boolean; canNext: boolean }>()
const emit = defineEmits<{ step: [dir: -1 | 1]; pick: [period: Period] }>()
// A page whose period is not a `Period` (Trajets) brings its own sheet in the `sheet` slot

const { canQuickAdd, fabShown } = useQuickAddFab()
const sheet = ref(false)
const hidden = ref(false)
let scroller: HTMLElement | null = null
let state = initialScrollHide
const onScroll = () => {
  if (!scroller) return
  state = stepScrollHide(state, scroller.scrollTop)
  hidden.value = state.hidden
}
onMounted(() => {
  scroller = document.querySelector<HTMLElement>('.app-scroll')
  scroller?.addEventListener('scroll', onScroll, { passive: true })
})
onBeforeUnmount(() => scroller?.removeEventListener('scroll', onScroll))
</script>

<template>
  <div
    class="period-bar fixed inset-x-0 z-40 px-3 transition-transform duration-200 md:static md:z-30 md:px-0 md:translate-y-0"
    :class="[
      canQuickAdd ? 'bottom-(--fab-bottom) max-md:m-0' : 'bottom-[calc(4.25rem+env(safe-area-inset-bottom))]',
      { 'max-md:pr-(--fab-room)': fabShown },
      hidden && !sheet ? 'translate-y-[calc(100%+6rem)]' : 'translate-y-0',
    ]"
    data-testid="period-bar"
  >
    <div class="mx-auto flex max-w-lg items-center gap-1 rounded-2xl border border-slate-800 bg-slate-900/95 p-1 shadow-lg backdrop-blur-md md:max-w-none md:shadow-none" :class="{ 'max-md:h-14': canQuickAdd }">
      <button type="button" class="tap flex shrink-0 items-center justify-center rounded-xl text-slate-300 hover:text-white disabled:opacity-30" :disabled="!canPrevious" :aria-label="$t('period.bar.previous')" @click="emit('step', -1)">
        <ChevronLeft class="h-5 w-5" aria-hidden="true" />
      </button>
      <button type="button" class="tap-text @container flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold text-white" :aria-label="$t('period.bar.open', { period: label })" @click="sheet = true">
        <CalendarDays class="h-4 w-4 shrink-0 text-slate-400 @max-[11rem]:hidden" aria-hidden="true" />
        <!-- A free range is long and the bar narrow beside the "+": it takes two lines rather than being cut -->
        <span class="line-clamp-2 leading-tight">{{ label }}</span>
        <span v-if="rounded" class="truncate text-xs font-normal text-slate-400 max-sm:sr-only">{{ $t('period.bar.rounded') }}</span>
      </button>
      <button type="button" class="tap flex shrink-0 items-center justify-center rounded-xl text-slate-300 hover:text-white disabled:opacity-30" :disabled="!canNext" :aria-label="$t('period.bar.next')" @click="emit('step', 1)">
        <ChevronRight class="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  </div>
  <!-- On the body: a page puts the bar in a sticky, blurred wrapper, and an ancestor with a filter or a transform becomes the
       containing block of a fixed descendant (the sheet would shrink into the wrapper) and its stacking context caps the layer -->
  <Teleport to="body">
    <slot name="sheet" :open="sheet" :set-open="(v: boolean) => (sheet = v)">
      <PeriodSheet v-if="period" v-model:open="sheet" :period="period" @pick="emit('pick', $event)" />
    </slot>
  </Teleport>
</template>
