<script setup lang="ts">
import { computed, ref } from 'vue'
import { WifiOff } from '@/icons'
import { useOfflineStore } from '@/stores/offline'
import { formatDayTime } from '@/utils/dates'

// Why the figures may be old, and how old: shown while the server cannot be reached
const offline = useOfflineStore()
const retrying = ref(false)
const since = computed(() => (offline.savedDataAt === null ? null : formatDayTime(new Date(offline.savedDataAt).toISOString())))

async function retry() {
  retrying.value = true
  await offline.reconnect()
  retrying.value = false
}
</script>

<template>
  <div v-if="offline.connectionLost" role="status" data-testid="connection-banner" class="flex items-center gap-2 border-b border-warning-500/20 bg-warning-500/10 px-4 text-xs text-warning-300">
    <WifiOff class="size-4 shrink-0" aria-hidden="true" />
    <p class="min-w-0 flex-1 py-2">
      <strong>{{ offline.isOnline ? $t('shell.offline.bannerUnreachable') : $t('shell.offline.bannerOffline') }}</strong>
      {{ since ? $t('shell.offline.savedData', { date: since }) : '' }}
    </p>
    <button type="button" class="tap-text shrink-0 px-2 font-semibold text-slate-100 underline disabled:opacity-50" :disabled="retrying" @click="retry">{{ $t('common.retry') }}</button>
  </div>
</template>
