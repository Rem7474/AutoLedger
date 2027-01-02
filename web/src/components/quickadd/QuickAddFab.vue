<script setup lang="ts">
import { Plus } from '@/icons'
import { useQuickAddFab } from '@/composables/useQuickAddFab'
import { useQuickAddStore } from '@/stores/quickAdd'

// The add button of a phone (the sidebar carries "Quick add" from `md`): it floats above the tab bar, whatever the scroll.
// Its place and the room left for it come from the `--fab-*` variables of main.css. Every sheet and dialog is above it.
const quickAdd = useQuickAddStore()
const { fabShown } = useQuickAddFab()
</script>

<template>
  <button
    v-if="fabShown"
    type="button"
    class="fixed right-3 bottom-(--fab-bottom) z-40 flex size-14 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-black/50 transition-colors [view-transition-name:quick-add-fab] hover:bg-rose-500 active:bg-rose-700 md:hidden"
    :aria-label="$t('shell.navigation.quickAdd')"
    :title="$t('shell.navigation.quickAdd')"
    data-testid="mobile-quick-add-button"
    @click="quickAdd.open()"
  >
    <Plus class="h-6 w-6" aria-hidden="true" />
  </button>
</template>
