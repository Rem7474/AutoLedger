<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { WifiOff } from '@/icons'
import { api } from '@/services/api'
import { t } from '@/i18n'
import { formatDistance } from '@/units'
import { useOfflineStore } from '@/stores/offline'
import { buildOdometerPayload, checkOdometer, isQueued, toLocalDateInput } from '@/utils/quickAdd'
import QuickFormShell from './QuickFormShell.vue'
import QuickOdometerField from './QuickOdometerField.vue'
import QuickDateLine from './QuickDateLine.vue'

const props = defineProps<{ vehicle: any }>()
const emit = defineEmits<{ saved: [result: { queued: boolean; message: string }] }>()
const offlineStore = useOfflineStore()

const form = reactive({
  date: toLocalDateInput(new Date()),
  odometer: '',
  notes: '',
})

const saving = ref(false)
const error = ref('')
const odometerConfirmed = ref(false)
watch(odometerConfirmed, () => (error.value = ''))

async function submit() {
  error.value = ''
  if (!offlineStore.isOnline) {
    error.value = t('quickadd.quickOdometerForm.offlineUnavailable')
    return
  }
  if (checkOdometer(form.odometer, props.vehicle.current_odometer) === 'below' && !odometerConfirmed.value) {
    error.value = t('quickadd.odometerField.confirmRequired', { last: formatDistance(Math.round(props.vehicle.current_odometer)) })
    return
  }
  let payload: ReturnType<typeof buildOdometerPayload>
  try {
    payload = buildOdometerPayload({ ...form })
  } catch (err: any) {
    error.value = err.message
    return
  }
  saving.value = true
  try {
    const result = await api.createOdometerCheckpoint(props.vehicle.id, payload)
    emit('saved', { queued: isQueued(result), message: t('quickadd.quickOdometerForm.message', { distance: formatDistance(payload.odometer) }) })
  } catch (err: any) {
    error.value = err?.message || t('quickadd.quickOdometerForm.saveFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <QuickFormShell :submit-label="$t('quickadd.quickOdometerForm.saveReading')" :saving="saving" :error="error" @submit="submit">
    <p v-if="!offlineStore.isOnline" role="status" class="flex items-center gap-2 rounded-xl border border-warning-500/30 bg-warning-500/10 px-3 py-2 text-xs text-warning-300">
      <WifiOff class="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{{ $t('quickadd.quickOdometerForm.offlineUnavailable') }}</span>
    </p>

    <QuickOdometerField id="qo-odometer" v-model="form.odometer" v-model:confirmed="odometerConfirmed" :last="vehicle.current_odometer" />

    <QuickDateLine id="qo-date" v-model="form.date" />

    <div>
      <label for="qo-notes" class="quick-label">{{ $t('common.notes') }}</label>
      <input id="qo-notes" v-model="form.notes" type="text" class="quick-input" :placeholder="$t('quickadd.quickOdometerForm.notesPlaceholder')" />
    </div>
  </QuickFormShell>
</template>
