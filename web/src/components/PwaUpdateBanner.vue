<script setup lang="ts">
import { computed } from 'vue'
import { RefreshCw, X } from '@/icons'
import { usePwaUpdate } from '@/composables/usePwaUpdate'

const { updateAvailable, updating, dismissed, applyPwaUpdate, dismissPwaUpdate } = usePwaUpdate()
const visible = computed(() => updateAvailable.value && !dismissed.value)
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="translate-y-2 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="translate-y-2 opacity-0"
  >
    <div
      v-if="visible"
      role="status"
      aria-live="polite"
      class="card fixed left-3 right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:left-auto md:right-4 md:bottom-4 z-50 flex items-center gap-3 border-info-500/30 p-3 shadow-xl shadow-slate-950/60"
    >
      <RefreshCw
        class="h-4 w-4 shrink-0 text-info-400"
        :class="{ 'animate-spin': updating }"
        aria-hidden="true"
      />
      <p class="min-w-0 flex-1 text-xs font-medium text-slate-200">
        {{ $t('shell.pwa.updateAvailable') }}
      </p>
      <button
        type="button"
        class="btn btn-primary shrink-0"
        :disabled="updating"
        @click="applyPwaUpdate()"
      >
        {{ updating ? $t('shell.pwa.updating') : $t('shell.pwa.updateAction') }}
      </button>
      <button
        type="button"
        class="row-action shrink-0"
        :aria-label="$t('common.close')"
        @click="dismissPwaUpdate"
      >
        <X class="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  </Transition>
</template>
