<script setup lang="ts">
import { roleLabel } from '@/utils/vehicles'
import { t } from '@/i18n'
import { computed, nextTick, ref, watch } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'
import { useAuthStore } from '@/stores/auth'
import { api, type VehiclePerson, type Vehicle } from '@/services/api'
import { useConfirm } from '@/composables/useConfirm'
import { RefreshCw, UserPlus, ShieldCheck, Star, Pencil } from '@/icons'
import ModalShell from '@/components/ModalShell.vue'

// Who can access a vehicle: the owner adds members and changes their role, a member can leave.
const props = defineProps<{ vehicle: Vehicle | null }>()
const open = defineModel<boolean>('open', { required: true })
const vehicleStore = useVehicleStore()
const authStore = useAuthStore()
const { showConfirm, showAlert } = useConfirm()

const membersVehicle = computed(() => props.vehicle)
const members = ref<any[]>([])
const loadingMembers = ref(false)
const newMemberEmail = ref('')
const newMemberRole = ref<'EDITOR' | 'VIEWER'>('EDITOR')
const addingMember = ref(false)
const updatingMemberId = ref<string | null>(null)
const people = ref<VehiclePerson[]>([])
const newPersonName = ref('')
const newMemberPersonId = ref('')
const addingPerson = ref(false)
const renamingPersonId = ref<string | null>(null)
const renameValue = ref('')
const isOwner = computed(() => membersVehicle.value?.role === 'OWNER')
// People who are not tied to an account yet: a new member can take one over, keeping its history.
const accountlessPeople = computed(() => people.value.filter((p) => !p.user_id))
const linkableMembers = computed(() => members.value.filter((m) => m.role !== 'OWNER'))

watch(open, async (isOpen) => {
  if (!isOpen || !props.vehicle) return
  newMemberEmail.value = ''
  newMemberRole.value = 'EDITOR'
  newMemberPersonId.value = ''
  newPersonName.value = ''
  renamingPersonId.value = null
  await loadMembers(props.vehicle.id)
})

async function loadMembers(vehicleId: string) {
  loadingMembers.value = true
  try {
    const [list, drivers] = await Promise.all([api.getVehicleMembers(vehicleId), api.getVehiclePeople(vehicleId)])
    members.value = list
    people.value = drivers
  } catch (err: any) {
    void showAlert(t('vehicles.vehicleMembersModal.loadError', { message: err.message }), t('shell.confirm.error'), 'danger')
  } finally {
    loadingMembers.value = false
  }
}

async function handleAddMember() {
  if (!membersVehicle.value || !newMemberEmail.value.trim()) return
  addingMember.value = true
  try {
    await api.addVehicleMember(membersVehicle.value.id, {
      email: newMemberEmail.value.trim(),
      role: newMemberRole.value,
      ...(newMemberPersonId.value ? { person_id: newMemberPersonId.value } : {}),
    })
    newMemberEmail.value = ''
    newMemberPersonId.value = ''
    await loadMembers(membersVehicle.value.id)
    void showAlert(t('vehicles.vehicleMembersModal.added'), t('common.success'), 'success')
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  } finally {
    addingMember.value = false
  }
}

async function runPersonAction(action: () => Promise<unknown>) {
  if (!membersVehicle.value) return
  try {
    await action()
    await loadMembers(membersVehicle.value.id)
    await vehicleStore.fetchVehicles()
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}

async function handleAddPerson() {
  const name = newPersonName.value.trim()
  if (!membersVehicle.value || !name) return
  addingPerson.value = true
  await runPersonAction(() => api.createVehiclePerson(membersVehicle.value!.id, name))
  newPersonName.value = ''
  addingPerson.value = false
}

async function startRename(p: VehiclePerson) {
  renamingPersonId.value = p.id
  renameValue.value = p.name
  await nextTick()
  document.getElementById(`rename-person-${p.id}`)?.focus()
}

async function handleRenamePerson(p: VehiclePerson) {
  const name = renameValue.value.trim()
  if (!name) return
  renamingPersonId.value = null
  if (name === p.name) return
  await runPersonAction(() => api.renameVehiclePerson(membersVehicle.value!.id, p.id, name))
}

function handleSetDefaultPerson(p: VehiclePerson) {
  return runPersonAction(() => api.setDefaultVehiclePerson(membersVehicle.value!.id, p.id))
}

function handleLinkPerson(p: VehiclePerson, userId: string) {
  if (!userId) return
  return runPersonAction(() => api.linkVehiclePerson(membersVehicle.value!.id, p.id, userId))
}

async function handleDeletePerson(p: VehiclePerson) {
  const ok = await showConfirm({
    title: t('vehicles.vehicleMembersModal.removePersonTitle'),
    message: t('vehicles.vehicleMembersModal.removePersonMessage', { name: p.name }),
    confirmText: t('vehicles.vehicleMembersModal.remove'),
    type: 'danger',
  })
  if (!ok) return
  await runPersonAction(() => api.deleteVehiclePerson(membersVehicle.value!.id, p.id))
}

async function handleUpdateMemberRole(m: any, newRole: string) {
  if (!membersVehicle.value || m.role === newRole) return
  updatingMemberId.value = m.user_id
  try {
    await api.updateVehicleMemberRole(membersVehicle.value.id, m.user_id, { role: newRole })
    await loadMembers(membersVehicle.value.id)
    void showAlert(t('vehicles.vehicleMembersModal.roleUpdated'), t('common.success'), 'success')
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  } finally {
    updatingMemberId.value = null
  }
}

async function handleRemoveMember(m: any) {
  if (!membersVehicle.value) return
  const isSelf = authStore.user?.id === m.user_id
  const ok = await showConfirm({
    title: isSelf ? t('vehicles.vehicleMembersModal.leaveTitle') : t('vehicles.vehicleMembersModal.removeTitle'),
    message: isSelf
      ? t('vehicles.vehicleMembersModal.leaveMessage', { name: membersVehicle.value.name })
      : t('vehicles.vehicleMembersModal.removeMessage', { email: m.user_email }),
    confirmText: isSelf ? t('vehicles.vehicleMembersModal.leave') : t('vehicles.vehicleMembersModal.remove'),
    type: 'danger',
  })
  if (!ok) return
  try {
    await api.removeVehicleMember(membersVehicle.value.id, m.user_id)
    if (isSelf) {
      open.value = false
      await vehicleStore.fetchVehicles()
    } else {
      await loadMembers(membersVehicle.value.id)
    }
    void showAlert(isSelf ? t('vehicles.vehicleMembersModal.left') : t('vehicles.vehicleMembersModal.revoked'), t('common.success'), 'success')
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}
</script>

<template>
  <ModalShell pane v-model:open="open" size="md" body-class="space-y-6 text-xs">
    <template #title>
      <div class="min-w-0">
        <h3 class="text-base font-bold text-white">{{ $t('vehicles.vehicleMembersModal.sharingAndAccess') }}</h3>
        <p class="text-xs text-slate-400 truncate">{{ membersVehicle?.name }}</p>
      </div>
    </template>

    <!-- Add Member Section (Owners only) -->
    <div
      v-if="membersVehicle?.role === 'OWNER'"
      class="bg-slate-800 rounded-xl p-4 space-y-3"
    >
      <div class="flex items-center gap-2">
        <UserPlus class="w-4 h-4 text-sky-400" />
        <h4 class="text-xs font-bold text-white">{{ $t('vehicles.vehicleMembersModal.addAMember') }}</h4>
      </div>
      <p class="text-xs text-slate-400">
        {{ $t('vehicles.vehicleMembersModal.inviteACoDriverOr') }}
      </p>

      <form @submit.prevent="handleAddMember" class="space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <div class="sm:col-span-7">
            <label for="new-member-email" class="sr-only">{{ $t('vehicles.vehicleMembersModal.memberEmail') }}</label>
            <input
              id="new-member-email"
              v-model="newMemberEmail"
              type="email"
              required
              :placeholder="$t('vehicles.vehicleMembersModal.emailExampleCom')"
              class="field placeholder-slate-400 focus:border-sky-500"
            />
          </div>
          <div class="sm:col-span-5">
            <label for="new-member-role" class="sr-only">{{ $t('vehicles.vehicleMembersModal.memberRole') }}</label>
            <select
              id="new-member-role"
              v-model="newMemberRole"
              class="field focus:border-sky-500"
            >
              <option value="EDITOR">{{ $t('vehicles.vehicleMembersModal.coDriverEditor') }}</option>
              <option value="VIEWER">{{ $t('vehicles.vehicleMembersModal.readOnly') }}</option>
            </select>
          </div>
        </div>

        <div v-if="accountlessPeople.length">
          <label for="new-member-person" class="sr-only">{{ $t('vehicles.vehicleMembersModal.takeOverDriver') }}</label>
          <select id="new-member-person" v-model="newMemberPersonId" class="field focus:border-sky-500">
            <option value="">{{ $t('vehicles.vehicleMembersModal.noExistingDriver') }}</option>
            <option v-for="p in accountlessPeople" :key="p.id" :value="p.id">
              {{ $t('vehicles.vehicleMembersModal.takeOverDriverOption', { name: p.name }) }}
            </option>
          </select>
        </div>

        <div class="flex items-center justify-between gap-3 pt-1">
          <p class="text-xs text-slate-400 leading-tight">
            <ShieldCheck class="w-3 h-3 text-success-400 inline mr-0.5 -mt-0.5" />
            {{ $t('vehicles.vehicleMembersModal.yourTeslamateApiKeysAnd') }}
          </p>
          <button
            type="submit"
            :disabled="addingMember || !newMemberEmail.trim()"
            class="btn btn-primary shrink-0"
          >
            <RefreshCw v-if="addingMember" class="w-3.5 h-3.5 animate-spin" />
            <UserPlus v-else class="w-3.5 h-3.5" />
            <span>{{ $t('vehicles.vehicleMembersModal.add') }}</span>
          </button>
        </div>
      </form>
    </div>

    <!-- Members List -->
    <div class="space-y-3">
      <div class="flex items-center justify-between">
        <h4 class="text-xs font-bold text-white">{{ $t('vehicles.vehicleMembersModal.authorizedMembers') }}</h4>
        <span class="text-xs text-slate-400">{{ $t('vehicles.vehicleMembersModal.memberS', { length: members.length }) }}</span>
      </div>

      <div v-if="loadingMembers" class="py-8 text-center text-xs text-slate-400">
        {{ $t('vehicles.vehicleMembersModal.loadingTheAccess') }}
      </div>

      <div v-else-if="members.length === 0" class="py-6 text-center text-xs text-slate-400 bg-slate-800 rounded-xl">
        {{ $t('vehicles.vehicleMembersModal.noMemberFound') }}
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="m in members"
          :key="m.user_id"
          class="bg-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0"
              :class="m.role === 'OWNER' ? 'bg-slate-700/60 text-slate-100 border border-slate-600/40' : 'bg-slate-800 text-slate-300 border border-transparent'"
            >
              {{ (m.user_email || '?').charAt(0).toUpperCase() }}
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-semibold text-white truncate">{{ m.user_email }}</span>
                <span
                  v-if="m.user_id === authStore.user?.id"
                  class="text-xs px-1.5 py-0.2 bg-slate-800 text-slate-400 rounded"
                >
                  {{ $t('vehicles.vehicleMembersModal.you') }}
                </span>
              </div>
              <div class="flex items-center gap-1.5 mt-0.5">
                <span
                  class="text-xs px-2 py-0.5 rounded-full font-semibold"
                  :class="{
                    'bg-warning-500/10 text-warning-400 border border-warning-500/20': m.role === 'OWNER',
                    'bg-info-500/10 text-info-400 border border-info-500/20': m.role === 'EDITOR',
                    'bg-slate-800 text-slate-400 border border-slate-700': m.role === 'VIEWER',
                  }"
                >
                  {{ roleLabel(m.role) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Member Management Actions -->
          <div class="flex items-center gap-2 shrink-0">
            <!-- If current user is OWNER and this member is not OWNER: allow role change or removal -->
            <template v-if="membersVehicle?.role === 'OWNER' && m.role !== 'OWNER'">
              <label :for="'member-role-' + m.user_id" class="sr-only">{{ $t('vehicles.vehicleMembersModal.roleOfTheMember', { user_email: m.user_email }) }}</label>
              <select
                :id="'member-role-' + m.user_id"
                :value="m.role"
                :disabled="updatingMemberId === m.user_id"
                @change="handleUpdateMemberRole(m, ($event.target as HTMLSelectElement).value)"
                class="field text-slate-200 focus:border-sky-500"
              >
                <option value="EDITOR">{{ $t('vehicles.vehicleMembersModal.coDriver') }}</option>
                <option value="VIEWER">{{ $t('vehicles.vehicleMembersModal.viewer') }}</option>
              </select>

              <button
                type="button"
                @click="handleRemoveMember(m)"
                class="tap-text rounded-lg px-2 text-xs font-semibold text-critical-400 transition-colors hover:bg-critical-500/10 hover:text-critical-300"
                :aria-label="$t('vehicles.vehicleMembersModal.removeAccess')"
              >
                {{ $t('vehicles.vehicleMembersModal.remove') }}
              </button>
            </template>

            <!-- If current user is non-owner and viewing themselves: allow leaving -->
            <template v-else-if="membersVehicle?.role !== 'OWNER' && m.user_id === authStore.user?.id">
              <button
                type="button"
                @click="handleRemoveMember(m)"
                class="tap-text rounded-lg px-2 text-xs font-semibold text-critical-400 transition-colors hover:bg-critical-500/10 hover:text-critical-300"
              >
                {{ $t('vehicles.vehicleMembersModal.leave') }}
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- Drivers: people who drive the vehicle, with or without an account -->
    <div class="space-y-3">
      <div>
        <h4 class="text-xs font-bold text-white">{{ $t('vehicles.vehicleMembersModal.drivers') }}</h4>
        <p class="text-xs text-slate-400 mt-1">{{ $t('vehicles.vehicleMembersModal.driversHint') }}</p>
      </div>

      <div class="space-y-2">
        <div
          v-for="p in people"
          :key="p.id"
          class="bg-slate-800 rounded-xl p-3 flex items-center justify-between gap-3 flex-wrap"
        >
          <form v-if="renamingPersonId === p.id" class="flex w-full flex-wrap items-center gap-2" @submit.prevent="handleRenamePerson(p)">
            <label :for="'rename-person-' + p.id" class="sr-only">{{ $t('vehicles.vehicleMembersModal.driverName') }}</label>
            <input :id="'rename-person-' + p.id" v-model="renameValue" type="text" maxlength="80" required autocomplete="off" enterkeyhint="done" class="field min-w-0 flex-1 focus:border-sky-500" />
            <button type="submit" class="btn btn-secondary tap" :disabled="!renameValue.trim()">{{ $t('common.save') }}</button>
            <button type="button" class="tap-text rounded-lg px-2 text-xs font-semibold text-slate-400 hover:text-white" @click="renamingPersonId = null">{{ $t('common.cancel') }}</button>
          </form>

          <div v-if="renamingPersonId !== p.id" class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-semibold text-white truncate">{{ p.name }}</span>
              <button v-if="isOwner" type="button" class="tap row-action -my-3" :title="$t('vehicles.vehicleMembersModal.rename')" :aria-label="$t('vehicles.vehicleMembersModal.renameDriver', { name: p.name })" @click="void startRename(p)">
                <Pencil class="h-4 w-4" aria-hidden="true" />
              </button>
              <span v-if="p.is_default" class="text-xs px-2 py-0.5 rounded-full font-semibold bg-sky-500/10 text-sky-300 border border-sky-500/20 flex items-center gap-1">
                <Star class="w-3 h-3" />
                {{ $t('vehicles.vehicleMembersModal.defaultDriver') }}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5 truncate">
              {{ p.user_email || $t('vehicles.vehicleMembersModal.noAccount') }}
            </p>
          </div>

          <div v-if="isOwner && renamingPersonId !== p.id" class="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              v-if="!p.is_default"
              type="button"
              @click="handleSetDefaultPerson(p)"
              class="btn btn-secondary tap"
            >
              {{ $t('vehicles.vehicleMembersModal.makeDefault') }}
            </button>
            <template v-if="!p.user_id">
              <label :for="'link-person-' + p.id" class="sr-only">{{ $t('vehicles.vehicleMembersModal.linkAccountOf', { name: p.name }) }}</label>
              <select
                v-if="linkableMembers.length"
                :id="'link-person-' + p.id"
                value=""
                @change="handleLinkPerson(p, ($event.target as HTMLSelectElement).value)"
                class="field text-slate-200 focus:border-sky-500"
              >
                <option value="">{{ $t('vehicles.vehicleMembersModal.linkAccount') }}</option>
                <option v-for="m in linkableMembers" :key="m.user_id" :value="m.user_id">{{ m.user_email }}</option>
              </select>
              <button
                type="button"
                @click="handleDeletePerson(p)"
                class="tap-text rounded-lg px-2 text-xs font-semibold text-critical-400 transition-colors hover:bg-critical-500/10 hover:text-critical-300"
                :aria-label="$t('vehicles.vehicleMembersModal.removeDriver')"
              >
                {{ $t('vehicles.vehicleMembersModal.remove') }}
              </button>
            </template>
          </div>
        </div>
      </div>

      <form v-if="isOwner" @submit.prevent="handleAddPerson" class="flex items-center gap-2">
        <label for="new-person-name" class="sr-only">{{ $t('vehicles.vehicleMembersModal.driverName') }}</label>
        <input
          id="new-person-name"
          v-model="newPersonName"
          type="text"
          maxlength="80"
          :placeholder="$t('vehicles.vehicleMembersModal.driverNamePlaceholder')"
          class="field placeholder-slate-400 focus:border-sky-500"
        />
        <button
          type="submit"
          :disabled="addingPerson || !newPersonName.trim()"
          class="btn btn-primary shrink-0"
        >
          <UserPlus class="w-3.5 h-3.5" />
          <span>{{ $t('vehicles.vehicleMembersModal.add') }}</span>
        </button>
      </form>
    </div>

    <template #footer>
      <button type="button" @click="open = false" class="btn btn-lg btn-secondary">
        {{ $t('common.close') }}
      </button>
    </template>
  </ModalShell>
</template>
