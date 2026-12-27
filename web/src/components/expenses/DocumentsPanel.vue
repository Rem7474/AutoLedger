<script setup lang="ts">
import ListSkeleton from '@/components/ListSkeleton.vue'
import EmptyState from '@/components/EmptyState.vue'
import ListSummary from '@/components/ListSummary.vue'
import StatusLabel from '@/components/StatusLabel.vue'
import RowDeleteButton from '@/components/RowDeleteButton.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import { computed, ref } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'
import type { ExpenseDocumentHeader } from '@/services/api'
import { Paperclip, FileText, Download, Eye, UploadCloud, Loader2 } from '@/icons'
import { formatDate, formatFileSize } from '@/utils/expenses'
import { t } from '@/i18n'

const props = defineProps<{ documents: ExpenseDocumentHeader[]; loading: boolean; loadingDocId: string | null }>()
const emit = defineEmits<{
  upload: []
  delete: [document: ExpenseDocumentHeader]
  'view-document': [docId: string | null | undefined, filename?: string | null, download?: boolean]
}>()
const vehicleStore = useVehicleStore()
const linkedCount = computed(() => props.documents.filter((d) => d.linked_expenses_count > 0).length)
const unlinkedCount = computed(() => props.documents.length - linkedCount.value)
const docFilter = ref<'all' | 'unlinked'>('all')
const filterOptions = computed(() => [
  { value: 'all', label: t('expenses.documentsPanel.all') },
  { value: 'unlinked', label: `${t('expenses.documentsPanel.notLinked')} (${unlinkedCount.value})` },
])
const filteredDocuments = computed(() =>
  docFilter.value === 'unlinked' ? props.documents.filter((d) => d.linked_expenses_count === 0) : props.documents,
)
</script>

<template>
  <div class="space-y-4">
    <ListSkeleton v-if="loading" />
    <EmptyState v-else-if="!documents.length" :icon="Paperclip" :title="$t('expenses.documentsPanel.noReceiptOrInvoiceUploaded')">
      {{ $t('expenses.documentsPanel.receiptsInvoicesTicketsWorkshopReports') }}
      <template v-if="vehicleStore.canEdit" #actions>
        <button type="button" @click="emit('upload')" class="btn btn-secondary">
          <UploadCloud class="w-4 h-4" />
          {{ $t('expenses.documentsPanel.uploadAFirstDocument') }}
        </button>
      </template>
    </EmptyState>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <ListSummary
          :chips="[
            { label: $t('expenses.documentsPanel.linked'), value: String(linkedCount), tone: 'emerald' },
            { label: $t('expenses.documentsPanel.notLinked'), value: String(unlinkedCount), tone: unlinkedCount ? 'amber' : 'slate' },
          ]"
        >
          {{ $t('expenses.documentsPanel.documentS', { count: documents.length }, documents.length) }}
        </ListSummary>
        <SegmentedControl
          v-if="unlinkedCount > 0"
          v-model="docFilter"
          :options="filterOptions"
          :label="$t('expenses.expensesView.receipts')"
        />
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          v-for="d in filteredDocuments"
          :key="d.id"
          class="p-4 card flex flex-col justify-between gap-3 hover:border-slate-700 transition-colors"
        >
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="p-2 rounded-xl bg-slate-800 text-slate-300 shrink-0">
                  <FileText class="w-5 h-5" aria-hidden="true" />
                </div>
                <div class="min-w-0">
                  <h4 class="text-sm font-semibold text-white truncate" :title="d.filename">
                    {{ d.filename }}
                  </h4>
                  <p class="text-xs text-slate-400">
                    {{ formatDate(d.created_at) }} · {{ formatFileSize(d.file_size) }}
                  </p>
                </div>
              </div>
              <StatusLabel
                :tone="d.linked_expenses_count > 0 ? 'info' : 'attention'"
                :label="d.linked_expenses_count > 0 ? $t('expenses.documentsPanel.linkedExpenses', { count: d.linked_expenses_count }) : $t('expenses.documentsPanel.notLinked')"
              />
            </div>

            <p v-if="d.description" class="text-xs text-slate-300 italic pl-1">
              « {{ d.description }} »
            </p>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-slate-800/80">
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                @click="emit('view-document', d.id, d.filename, false)"
                :disabled="loadingDocId === d.id"
                class="btn btn-secondary"
                :title="$t('expenses.documentsPanel.viewTheFile')"
              >
                <Loader2 v-if="loadingDocId === d.id" class="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <Eye v-else class="w-3.5 h-3.5" aria-hidden="true" />
                <span>{{ $t('expenses.documentsPanel.open') }}</span>
              </button>
              <button
                type="button"
                @click="emit('view-document', d.id, d.filename, true)"
                class="btn btn-secondary"
                :title="$t('expenses.documentsPanel.downloadTheFile')"
              >
                <Download class="w-3.5 h-3.5" aria-hidden="true" />
                <span>{{ $t('expenses.documentsPanel.download') }}</span>
              </button>
            </div>

            <RowDeleteButton
              v-if="vehicleStore.canEdit"
              :label="$t('expenses.documentsPanel.deleteThisDocument')"
              @click="emit('delete', d)"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
