<script setup lang="ts">
import { computed, onScopeDispose, ref, watch, type Component } from 'vue'
import { X } from '@/icons'
import { useEscapeToClose } from '@/composables/useEscapeToClose'
import SheetGrabber from '@/components/SheetGrabber.vue'
import { useSheetSwipe } from '@/composables/useSheetSwipe'
import { useIsMobile } from '@/composables/useIsMobile'
import { useKeyboardInset } from '@/composables/useKeyboardInset'
import { modalFooterClass, modalLayerClass, modalWidthClass, type ModalSize } from '@/utils/modal'

// The frame every modal shares: backdrop on its own layer, a panel of one of three widths, a header with its title, an
// optional icon and the close button, a scrolling body and an optional footer. A click on the backdrop and Escape close it;
// v-dialog on the panel keeps the focus inside and protects what has been typed. Extra attributes land on the panel.
// On a phone the panel is a bottom sheet: full width, anchored to the bottom edge, rounded on top, sliding up, and pulled
// down by its handle, its header or its content (scrolled to the top) to close. The sheet sits above the on-screen keyboard.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    title?: string
    icon?: Component
    iconClass?: string
    size?: ModalSize
    nested?: boolean
    bodyClass?: string
    footerClass?: string
    /** Names the scrolling body as a region and makes it reachable by keyboard: for content with nothing to focus in it. */
    bodyLabel?: string
    /** A form that edits a record: on a wide screen it is a panel on the right edge, beside the list that stays usable; on a phone it is the sheet. */
    pane?: boolean
  }>(),
  { size: 'md', nested: false, pane: false, bodyClass: 'space-y-4', footerClass: 'justify-end gap-2' },
)
const open = defineModel<boolean>('open', { required: true })
useEscapeToClose(open, () => (open.value = false))
const panel = ref<HTMLElement | null>(null)
useSheetSwipe(panel, () => (open.value = false))

// The sheet is lifted by a margin, not a transform: the transform belongs to the slide-up and to the pull to close.
const isMobile = useIsMobile()
const { covered, visibleHeight } = useKeyboardInset(() => open.value && isMobile.value, panel)
const keyboardStyle = computed(() =>
  covered.value && visibleHeight.value
    ? { marginBottom: `${covered.value}px`, maxHeight: `min(92dvh, ${Math.floor(visibleHeight.value * 0.94)}px)` }
    : undefined,
)

// The page leaves room for the panel on a wide screen (see .has-pane in main.css).
const PANE_CLASS = 'has-pane'
const releasePane = () => typeof document !== 'undefined' && document.documentElement.classList.remove(PANE_CLASS)
watch(
  () => props.pane && open.value,
  (on) => (on && typeof document !== 'undefined' ? document.documentElement.classList.add(PANE_CLASS) : releasePane()),
  { immediate: true },
)
onScopeDispose(releasePane)

const layer = computed(() => modalLayerClass(props.nested))
const width = computed(() => modalWidthClass(props.size))
const footer = computed(() => modalFooterClass(props.footerClass))
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 m-0 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
    :class="[layer, pane && 'pane-layer']"
    @click.self="open = false"
  >
    <div ref="panel" v-dialog v-bind="$attrs" class="modal-panel bg-slate-900 border border-slate-800 max-sm:border-b-0 rounded-t-2xl sm:rounded-2xl w-full max-sm:max-w-none max-h-[92dvh] sm:max-h-[calc(100dvh-2rem)] flex flex-col shadow-2xl overflow-hidden sm:my-auto" :class="[width, pane && 'pane-panel']" :style="keyboardStyle">
      <SheetGrabber class="pt-2 pb-1 sm:hidden bg-slate-900/95" />
      <div class="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0 bg-slate-900/95 max-sm:touch-none">
        <slot name="title">
          <h3 class="text-base font-bold text-white flex items-center gap-2 min-w-0">
            <component :is="icon" v-if="icon" class="w-5 h-5 shrink-0" :class="iconClass" aria-hidden="true" />
            {{ title }}
          </h3>
        </slot>
        <div class="flex items-center gap-1.5 shrink-0">
          <slot name="actions" />
          <button type="button" class="tap text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors max-sm:sr-only" :aria-label="$t('common.close')" @click="open = false">
            <X class="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="p-5 overflow-y-auto flex-1 overscroll-contain" :class="bodyClass" :tabindex="bodyLabel ? 0 : undefined" :role="bodyLabel ? 'region' : undefined" :aria-label="bodyLabel">
        <slot />
      </div>

      <div v-if="$slots.footer" :class="footer">
        <slot name="footer" />
      </div>
    </div>
  </div>
</template>
