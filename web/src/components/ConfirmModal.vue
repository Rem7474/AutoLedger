<script setup lang="ts">
import { watch, nextTick, ref } from 'vue'
import { useConfirm } from '@/composables/useConfirm'
import { Trash2, AlertTriangle, Info, CheckCircle2, X } from '@/icons'
import { useEscapeToClose } from '@/composables/useEscapeToClose'
import { useSheetSwipe } from '@/composables/useSheetSwipe'
import SheetGrabber from '@/components/SheetGrabber.vue'

const { isOpen, options, onConfirm, onAlternative, onCancel } = useConfirm()
const confirmBtnRef = ref<HTMLButtonElement | null>(null)
const cancelBtnRef = ref<HTMLButtonElement | null>(null)

useEscapeToClose(isOpen, onCancel)
// A confirmation is a bottom sheet on a phone (actions under the thumb, pull down to cancel) and a centred dialog from `sm`
const panel = ref<HTMLElement | null>(null)
useSheetSwipe(panel, onCancel)

watch(isOpen, async (open) => {
  if (open) {
    await nextTick()
    // Focus cancel button by default for destructive actions, or confirm button for alerts
    if (options.value.isAlert) {
      confirmBtnRef.value?.focus()
    } else {
      cancelBtnRef.value?.focus()
    }
  }
})
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="isOpen"
        class="fixed inset-0 z-confirm flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto"
        @click.self="onCancel"
      >
        <Transition
          enter-active-class="transition duration-200 ease-out"
          enter-from-class="opacity-0 sm:scale-95 sm:translate-y-2"
          enter-to-class="opacity-100 sm:scale-100 sm:translate-y-0"
          leave-active-class="transition duration-150 ease-in"
          leave-from-class="opacity-100 sm:scale-100 sm:translate-y-0"
          leave-to-class="opacity-0 sm:scale-95 sm:translate-y-2"
        >
          <div ref="panel" v-dialog
            v-if="isOpen"
            class="modal-panel relative w-full max-w-md max-sm:max-w-none bg-slate-900 border border-slate-800 max-sm:border-b-0 rounded-t-3xl sm:rounded-3xl p-6 max-sm:pt-2 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl shadow-black/80 space-y-5 overflow-hidden sm:my-auto"
            role="dialog"
            aria-modal="true"
          >
            <SheetGrabber class="sm:hidden" />
            <!-- Background glow accent -->
            <div
              class="absolute -top-12 -right-12 w-32 h-32 rounded-full blur-3xl pointer-events-none opacity-20"
              :class="{
                'bg-danger-500': options.type === 'danger',
                'bg-warning-500': options.type === 'warning',
                'bg-sky-500': options.type === 'info',
                'bg-success-500': options.type === 'success',
              }"
            />

            <!-- Header with Icon & Close -->
            <div class="flex items-start justify-between gap-4">
              <div class="flex items-center gap-3.5">
                <div
                  class="p-3 rounded-2xl flex items-center justify-center border"
                  :class="{
                    'bg-danger-500/10 text-danger-400 border-danger-500/20': options.type === 'danger',
                    'bg-warning-500/10 text-warning-400 border-warning-500/20': options.type === 'warning',
                    'bg-sky-500/10 text-sky-400 border-sky-500/20': options.type === 'info',
                    'bg-success-500/10 text-success-400 border-success-500/20': options.type === 'success',
                  }"
                >
                  <!-- A "danger" confirmation deletes; a "danger" alert reports a failure -->
                  <Trash2 v-if="options.type === 'danger' && !options.isAlert" class="w-5 h-5" />
                  <AlertTriangle v-else-if="options.type === 'danger' || options.type === 'warning'" class="w-5 h-5" />
                  <CheckCircle2 v-else-if="options.type === 'success'" class="w-5 h-5" />
                  <Info v-else class="w-5 h-5" />
                </div>
                <div>
                  <h3 class="text-base font-bold text-white tracking-tight">
                    {{ options.title }}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                @click="onCancel"
                class="tap p-1.5 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors max-sm:sr-only"
                :title="$t('common.close')" :aria-label="$t('common.close')"
              >
                <X class="w-4 h-4" />
              </button>
            </div>

            <!-- Body Message -->
            <div class="text-sm text-slate-300 leading-relaxed pl-1">
              {{ options.message }}
            </div>

            <!-- Actions -->
            <div class="flex items-center justify-end gap-3 pt-2 max-sm:flex-col-reverse max-sm:items-stretch">
              <button
                v-if="!options.isAlert"
                ref="cancelBtnRef"
                type="button"
                @click="onCancel"
                class="btn btn-lg btn-secondary max-sm:justify-center"
              >
                {{ options.cancelText || $t('common.cancel') }}
              </button>
              <button
                ref="confirmBtnRef"
                type="button"
                @click="onConfirm"
                class="px-5 py-2.5 rounded-xl text-xs font-semibold transition-all max-sm:py-3 max-sm:text-sm"
                :class="
                  options.alternativeText
                    ? 'text-danger-400 hover:bg-danger-500/10 active:bg-danger-500/20'
                    : {
                        'text-white shadow-lg bg-danger-600 hover:bg-danger-500 shadow-danger-600/30': options.type === 'danger',
                        'text-white shadow-lg bg-warning-600 hover:bg-warning-500 shadow-warning-600/30': options.type === 'warning',
                        'text-white shadow-lg bg-rose-600 hover:bg-rose-500 shadow-rose-600/30': options.type === 'info',
                        'text-white shadow-lg bg-success-600 hover:bg-success-500 shadow-success-600/30': options.type === 'success',
                      }
                "
              >
                {{ options.confirmText || $t('common.confirm') }}
              </button>
              <!-- The recommended way forward when two are offered: the prominent button, the confirm one stays quiet -->
              <button
                v-if="options.alternativeText"
                type="button"
                @click="onAlternative"
                class="btn btn-lg btn-primary px-5 max-sm:justify-center max-sm:py-3 max-sm:text-sm"
              >
                {{ options.alternativeText }}
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
