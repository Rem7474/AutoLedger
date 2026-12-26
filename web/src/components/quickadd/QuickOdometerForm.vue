<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { api, type Vehicle } from '@/services/api'
import { t } from '@/i18n'
import { formatDistance } from '@/units'
import { buildOdometerPayload, checkOdometer, isQueued, toLocalDateInput } from '@/utils/quickAdd'
import QuickFormShell from './QuickFormShell.vue'
import QuickOdometerField from './QuickOdometerField.vue'
import QuickDateLine from './QuickDateLine.vue'

const props = defineProps<{ vehicle: Vehicle }>()
const emit = defineEmits<{ saved: [result: { queued: boolean; message: string }] }>()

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
    <QuickOdometerField id="qo-odometer" v-model="form.odometer" v-model:confirmed="odometerConfirmed" :last="vehicle.current_odometer" />

    <QuickDateLine id="qo-date" v-model="form.date" />

    <div>
      <label for="qo-notes" class="quick-label">{{ $t('common.notes') }}</label>
      <input id="qo-notes" v-model="form.notes" type="text" class="quick-input" :placeholder="$t('quickadd.quickOdometerForm.notesPlaceholder')" />
    </div>
  </QuickFormShell>
</template>
