<script setup lang="ts">
import NumberInput from '@/components/NumberInput.vue'
import { t } from '@/i18n'
import DistanceInput from '@/components/DistanceInput.vue'
import { computed, ref, watch } from 'vue'
import { api, type ExpenseDocumentHeader, type Charge } from '@/services/api'
import { useStaleWrite } from '@/composables/useStaleWrite'
import { useConfirm } from '@/composables/useConfirm'
import { useDocumentAttach } from '@/composables/useDocumentAttach'
import { useVehicleStore } from '@/stores/vehicle'
import { Zap, Paperclip, FileText, Eye, UploadCloud, Calculator, ExternalLink } from '@/icons'
import AppDatePicker from '@/components/AppDatePicker.vue'
import { currencyPayload, formatDate, toLocalDateTimeInput } from '@/utils/expenses'
import ModalShell from '@/components/ModalShell.vue'
import DetailDeleteButton from '@/components/DetailDeleteButton.vue'
import ChargeAmountFields from '@/components/charges/ChargeAmountFields.vue'
import { loadMemory, rememberCharge } from '@/utils/quickAdd'
import PublicChargeCalculatorModal from '@/components/expenses/PublicChargeCalculatorModal.vue'
import { useSubmit } from '@/composables/useSubmit'
import { useSessionTariffCost } from '@/composables/useSessionTariffCost'
import { sessionPriceRequest } from '@/utils/tariffSession'
import { chargeDeletable, chargeFieldAccess, chargeOrigin } from '@/utils/chargeProvenance'
import { isHybridCapabilities, odometerRequired, readBatteryLevels } from '@/utils/hybridForms'
import { chargeCostToReview, teslamateChargeUrl, teslamateCostEditUrl } from '@/utils/teslamateCharges'

// Records a charge, or edits `editing`: the facts reported by TeslaMate are read-only, the cost and the notes are AutoLedger's.
const props = defineProps<{ vehicleId: string; editing: Charge | null; documents: ExpenseDocumentHeader[]; currentOdometer: number }>()
const emit = defineEmits<{
  saved: []
  // The charge goes with an Undo, handled by the page; the detail closes first
  delete: [charge: Charge]
  'document-added': [doc: ExpenseDocumentHeader]
  'view-document': [docId: string | null | undefined, filename?: string | null, download?: boolean]
}>()
const open = defineModel<boolean>('open', { required: true })
const { showAlert } = useConfirm()
const vehicleStore = useVehicleStore()
const { isUploadingDocument, onSelectExistingDoc, onFileInputChange } = useDocumentAttach(
  () => props.vehicleId,
  () => props.documents,
  (doc) => emit('document-added', doc)
)

const { explainStaleWrite } = useStaleWrite()
const editingCharge = computed(() => props.editing)
const baseCurrency = computed(() => vehicleStore.currency)
const sourceLocked = computed(() => chargeFieldAccess(editingCharge.value).sourceLocked)
// A plug-in hybrid splits its kilometres by the odometer, so it is required on a charge typed here; the battery
// percentages are optional and let the capacity be deduced
const isHybrid = computed(() => isHybridCapabilities(vehicleStore.capabilities))
const odometerNeeded = computed(() => odometerRequired(isHybrid.value, sourceLocked.value))
const batteryProblem = computed(() => (isHybrid.value ? readBatteryLevels(chargeForm.value.start_battery, chargeForm.value.end_battery).problem : null))
const deletable = computed(() => !!editingCharge.value && chargeDeletable(editingCharge.value))
function removeEditing() {
  const charge = editingCharge.value
  open.value = false
  if (charge) emit('delete', charge)
}

const chargeForm = ref({
  date: toLocalDateTimeInput(new Date()),
  end_date: '',
  kwh_added: '',
  cost: '',
  currency: baseCurrency.value,
  fx_rate: '',
  address: '',
  odometer: '',
  start_battery: '',
  end_battery: '',
  notes: '',
  document_id: null as string | null,
  document_filename: null as string | null,
  place_id: '',
})
const places = ref<{ id: string; name: string }[]>([])

// The vehicle's tariff prices a session that has no cost yet from its hours, whether it was typed here or synchronised
const pricesFromTariff = computed(() => open.value && chargeForm.value.currency === baseCurrency.value && !(editingCharge.value && editingCharge.value.cost !== null && editingCharge.value.cost !== undefined))
const tariffCost = useSessionTariffCost(
  () => sessionPriceRequest(props.vehicleId, chargeForm.value.date, chargeForm.value.end_date, chargeForm.value.kwh_added),
  pricesFromTariff,
)

const showPublicCalc = ref(false)
const amounts = ref<InstanceType<typeof ChargeAmountFields> | null>(null)
const suggestedPrice = computed(() => (editingCharge.value ? undefined : loadMemory(props.vehicleId).pricePerKwh))

function handleApplyPublicCalc(cost: number, calculatedKwh?: number, summaryNote?: string) {
  amounts.value?.setCost(cost)
  if (calculatedKwh && (!chargeForm.value.kwh_added || Number(chargeForm.value.kwh_added) <= 0)) {
    chargeForm.value.kwh_added = calculatedKwh.toFixed(3)
  }
  if (summaryNote) {
    if (chargeForm.value.notes) {
      chargeForm.value.notes += ' | ' + summaryNote
    } else {
      chargeForm.value.notes = summaryNote
    }
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  const c = props.editing
  if (!c) {
    chargeForm.value = {
      date: toLocalDateTimeInput(new Date()),
      end_date: '',
      kwh_added: '',
      cost: '',
      currency: baseCurrency.value,
      fx_rate: '',
      address: '',
      odometer: props.currentOdometer ? String(Math.round(props.currentOdometer)) : '',
      start_battery: '',
      end_battery: '',
      notes: '',
      document_id: null,
      document_filename: null,
      place_id: '',
    }
  } else {
    chargeForm.value = {
      date: toLocalDateTimeInput(new Date(c.date)),
      end_date: c.end_date ? toLocalDateTimeInput(new Date(c.end_date)) : '',
      kwh_added: String(c.kwh_added),
      cost: c.cost !== null && c.cost !== undefined ? String(c.cost) : '',
      currency: c.currency || baseCurrency.value,
      fx_rate: c.fx_rate ? String(c.fx_rate) : '',
      address: c.address || '',
      odometer: c.odometer ? String(Math.round(c.odometer)) : '',
      start_battery: c.start_battery_level != null ? String(c.start_battery_level) : '',
      end_battery: c.end_battery_level != null ? String(c.end_battery_level) : '',
      notes: c.notes || '',
      document_id: c.document_id || null,
      document_filename: c.document_filename || null,
      place_id: c.place_id || '',
    }
  }
  // The places only fill the optional category field: a failure just leaves it empty
  api.getChargingPlaces(props.vehicleId).then((res: any) => (places.value = res.places || [])).catch(() => (places.value = []))
})

const { pending: submitting, run: runOnce } = useSubmit()

async function handleSaveChargeAction() {
  if (!props.vehicleId) return
  if (batteryProblem.value) return
  const levels = isHybrid.value ? readBatteryLevels(chargeForm.value.start_battery, chargeForm.value.end_battery) : null
  const payload = {
    date: new Date(chargeForm.value.date).toISOString(),
    end_date: chargeForm.value.end_date ? new Date(chargeForm.value.end_date).toISOString() : null,
    kwh_added: Number(chargeForm.value.kwh_added),
    cost: Number(chargeForm.value.cost),
    ...currencyPayload(chargeForm.value, baseCurrency.value),
    address: chargeForm.value.address || null,
    odometer: chargeForm.value.odometer ? Number(chargeForm.value.odometer) : null,
    notes: chargeForm.value.notes || null,
    document_id: chargeForm.value.document_id || null,
    place_id: chargeForm.value.place_id || null,
    ...(levels ? { start_battery_level: levels.start, end_battery_level: levels.end } : {}),
  }
  try {
    if (editingCharge.value) {
      await api.updateCharge(props.vehicleId, editingCharge.value.id, { ...payload, expected_version: editingCharge.value.version })
    } else {
      await api.createCharge(props.vehicleId, payload)
      rememberCharge(props.vehicleId, { kwh: payload.kwh_added, cost: payload.cost, address: payload.address })
    }
    open.value = false
    emit('saved')
  } catch (err: any) {
    if (await explainStaleWrite(err)) {
      open.value = false
      emit('saved')
      return
    }
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}
const handleSaveCharge = () => runOnce(handleSaveChargeAction)

// A 0 reported by TeslaMate is confirmed as free here, or reopened to be completed.
const canConfirmFree = computed(() => !!editingCharge.value && editingCharge.value.cost !== null && chargeCostToReview(editingCharge.value))
const canReopenCost = computed(() => !!editingCharge.value?.cost_reviewed_at && editingCharge.value.cost_source !== 'MANUAL')
async function reviewCost(reviewed: boolean) {
  if (!editingCharge.value) return
  try {
    await api.setChargeCostReview(props.vehicleId, editingCharge.value.id, reviewed)
    open.value = false
    emit('saved')
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}

const detailsUrl = computed(() => teslamateChargeUrl(vehicleStore.activeVehicle, editingCharge.value))
// The cost of a synchronised charge that TeslaMate still reads again is set there: the form shows it, read-only
const setCostUrl = computed(() => teslamateCostEditUrl(vehicleStore.activeVehicle, editingCharge.value))
// Where the charge comes from, in one sentence by what it changes: a synchronised charge has read-only fields
// (the TeslaMate link is in the sentence); the others only say how they got here
const originNoteKey = computed(() => {
  switch (chargeOrigin(editingCharge.value ?? {})) {
    case 'TESLAMATE':
      return setCostUrl.value ? 'expenses.chargeModal.originTeslaMateCost' : 'expenses.chargeModal.originTeslaMate'
    case 'CSV':
      return 'expenses.chargeModal.originCsv'
    case 'WEBHOOK':
      return 'expenses.chargeModal.originAutomatic'
    default:
      return 'expenses.chargeModal.originManual'
  }
})
</script>

<template>
  <ModalShell pane v-model:open="open" size="md">
    <template #title>
        <div class="min-w-0 pr-2">
          <h3 class="text-base font-bold text-white flex items-center gap-2 truncate">
            <Zap class="w-5 h-5 text-info-400 shrink-0" />
            {{ !editingCharge ? $t('expenses.chargeModal.newCharge') : $t('expenses.chargeModal.editCharge') }}
          </h3>
          <p v-if="editingCharge" class="text-xs text-slate-400 mt-1" data-testid="charge-origin">
            <i18n-t :keypath="originNoteKey" tag="span">
              <template #link>
                <a v-if="detailsUrl" :href="detailsUrl" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2 inline-flex items-center gap-0.5 text-slate-100 hover:text-white font-medium" :title="$t('expenses.teslamateLinks.details')">TeslaMate<ExternalLink class="w-3 h-3" aria-hidden="true" /></a>
                <template v-else>TeslaMate</template>
              </template>
            </i18n-t>
          </p>
          <p v-if="canConfirmFree || canReopenCost" class="text-xs mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            <button v-if="canConfirmFree" type="button" class="text-info-400 hover:text-info-300 font-medium" :title="$t('expenses.costReview.confirmFreeHint')" @click="reviewCost(true)">
              {{ $t('expenses.costReview.confirmFree') }}
            </button>
            <button v-if="canReopenCost" type="button" class="text-info-400 hover:text-info-300 font-medium" @click="reviewCost(false)">
              {{ $t('expenses.costReview.reopen') }}
            </button>
          </p>
        </div>
    </template>

      <form id="charge-modal-form" @submit.prevent="handleSaveCharge" class="space-y-4">
        <div>
          <label for="charge-form-date" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.start') }}</label>
          <AppDatePicker id="charge-form-date" v-model="chargeForm.date" enable-time-picker required size="xs" :disabled="sourceLocked" />
        </div>
        <div>
          <label for="charge-form-end" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.endOptional') }}</label>
          <AppDatePicker id="charge-form-end" v-model="chargeForm.end_date" enable-time-picker clearable size="xs" :disabled="sourceLocked" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label for="charge-form-address" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.placeOptional') }}</label>
            <input id="charge-form-address" v-model="chargeForm.address" :placeholder="$t('expenses.chargeModal.chargerHome')" :disabled="sourceLocked" class="field" />
          </div>
          <div>
            <label for="charge-form-odometer" class="block text-xs font-semibold text-slate-300 mb-1">{{ odometerNeeded ? $t('expenses.chargeModal.odometer') : $t('expenses.chargeModal.odometerOptional') }}</label>
            <DistanceInput text id="charge-form-odometer" v-model="chargeForm.odometer" inputmode="numeric" min="0" :required="odometerNeeded" :disabled="sourceLocked" class="field" />
          </div>
        </div>
        <p v-if="odometerNeeded" class="text-xs text-slate-400 -mt-2" data-testid="charge-hybrid-odometer-hint">{{ $t('expenses.chargeModal.odometerHybridHint') }}</p>
        <div v-if="isHybrid" class="space-y-1.5" data-testid="charge-battery-levels">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label for="charge-form-start-battery" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.startBattery') }}</label>
              <NumberInput text id="charge-form-start-battery" v-model="chargeForm.start_battery" inputmode="numeric" min="0" max="100" :disabled="sourceLocked" class="field" />
            </div>
            <div>
              <label for="charge-form-end-battery" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.endBattery') }}</label>
              <NumberInput text id="charge-form-end-battery" v-model="chargeForm.end_battery" inputmode="numeric" min="0" max="100" :disabled="sourceLocked" class="field" />
            </div>
          </div>
          <p v-if="batteryProblem" class="text-xs text-critical-400" role="alert">{{ batteryProblem === 'range' ? $t('expenses.chargeModal.batteryRange') : $t('expenses.chargeModal.batteryOrder') }}</p>
          <p v-else class="text-xs text-slate-400">{{ $t('expenses.chargeModal.batteryHint') }}</p>
        </div>

        <ChargeAmountFields
          ref="amounts"
          v-model:kwh="chargeForm.kwh_added"
          v-model:cost="chargeForm.cost"
          id-prefix="charge-form"
          required
          :energy-readonly="sourceLocked"
          :cost-readonly="!!setCostUrl"
          :currency="chargeForm.currency"
          :suggested-price="suggestedPrice"
          :tariff="tariffCost"
        >
          <template #cost-action>
            <a v-if="setCostUrl" :href="setCostUrl" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2 inline-flex items-center gap-1 text-xs text-slate-100 hover:text-white font-medium">
              <ExternalLink class="w-3.5 h-3.5" />
              {{ $t('expenses.chargeModal.costInTeslaMate') }}
            </a>
            <button
              v-else
              type="button"
              @click="showPublicCalc = true"
              class="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 font-medium"
            >
              <Calculator class="w-3.5 h-3.5" />
              {{ $t('tariffs.publicModal.openCalculator') }}
            </button>
          </template>
        </ChargeAmountFields>
        <div v-if="chargeForm.currency !== baseCurrency">
          <label for="charge-form-fx-rate" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.conversionRate1', { currency: chargeForm.currency, base: baseCurrency }) }}</label>
          <NumberInput text id="charge-form-fx-rate" v-model="chargeForm.fx_rate" min="0.000001" required class="field" />
        </div>
        <div v-if="places.length">
          <label for="charge-form-place" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargingPlaces.chargeField') }}</label>
          <select id="charge-form-place" v-model="chargeForm.place_id" class="field">
            <option value="">{{ $t('expenses.chargingPlaces.noPlace') }}</option>
            <option v-for="p in places" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div>
          <label for="charge-form-notes" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('expenses.chargeModal.notesOptional') }}</label>
          <input id="charge-form-notes" v-model="chargeForm.notes" class="field" />
        </div>

        <!-- Justificatif / Facture -->
        <div class="space-y-2 bg-slate-800/40 p-3 rounded-xl border border-slate-700/60">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Paperclip class="w-3.5 h-3.5 text-sky-400" />
              {{ $t('expenses.chargeModal.receiptInvoice') }}
            </span>
            <span v-if="chargeForm.document_id" class="text-xs text-success-400 font-medium">{{ $t('expenses.chargeModal.linked') }}</span>
          </div>

          <div v-if="chargeForm.document_id" class="flex items-center justify-between p-2.5 bg-slate-900 border border-sky-500/30 rounded-xl">
            <div class="flex items-center gap-2 min-w-0">
              <FileText class="w-4 h-4 text-sky-400 shrink-0" />
              <span class="text-xs text-white truncate font-medium">{{ chargeForm.document_filename || $t('expenses.linkedInvoice') }}</span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                @click="emit('view-document', chargeForm.document_id, chargeForm.document_filename, false)"
                class="tap p-1 text-slate-400 hover:text-sky-400 rounded-lg hover:bg-slate-800"
                :title="$t('expenses.chargeModal.viewTheDocument')" :aria-label="$t('expenses.chargeModal.viewTheDocument')"
              >
                <Eye class="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                @click="chargeForm.document_id = null; chargeForm.document_filename = null"
                class="tap p-1 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-slate-800"
                :title="$t('expenses.chargeModal.detachTheReceipt')" :aria-label="$t('expenses.chargeModal.detachTheReceipt')"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div v-else class="space-y-2">
            <div class="flex flex-col sm:flex-row gap-2">
              <div class="flex-1" v-if="documents.length > 0">
                <label for="charge-existing-doc" class="sr-only">{{ $t('expenses.chargeModal.pickAnExistingInvoice') }}</label>
                <select
                  id="charge-existing-doc"
                  class="field text-slate-300"
                  @change="(e: any) => onSelectExistingDoc(e.target.value, chargeForm)"
                >
                  <option value="">{{ $t('expenses.chargeModal.attachAnExistingInvoice') }}</option>
                  <option v-for="d in documents" :key="d.id" :value="d.id">
                    {{ d.filename }} ({{ formatDate(d.created_at) }})
                  </option>
                </select>
              </div>
              <label class="cursor-pointer px-3 py-1.5 bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/30 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-colors">
                <UploadCloud class="w-3.5 h-3.5" />
                <span>{{ isUploadingDocument ? $t('expenses.uploading') : $t('expenses.newFile') }}</span>
                <input
                  type="file"
                  accept=".pdf,image/png,image/jpeg,image/webp"
                  class="hidden"
                  :disabled="isUploadingDocument"
                  @change="(e: any) => onFileInputChange(e, chargeForm)"
                />
              </label>
            </div>
            <p class="text-xs text-slate-400">
              {{ $t('expenses.chargeModal.pdfOrImageSuperchargerReceipt') }}
            </p>
          </div>
        </div>
      </form>

    <template #footer>
        <DetailDeleteButton v-if="editingCharge" class="mr-auto" :deletable="deletable" :can-edit="vehicleStore.canEdit" @delete="removeEditing" />
        <button type="button" @click="open = false" class="btn btn-lg btn-secondary">
          {{ $t('common.cancel') }}
        </button>
        <button :disabled="submitting" type="submit" form="charge-modal-form" class="btn btn-lg btn-primary">
          {{ $t('common.save') }}
        </button>
    </template>
  </ModalShell>

  <PublicChargeCalculatorModal
    v-model:open="showPublicCalc"
    :currency="chargeForm.currency"
    :initial-kwh="chargeForm.kwh_added ? Number(chargeForm.kwh_added) : null"
    @apply="handleApplyPublicCalc"
  />
</template>
