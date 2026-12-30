import { createUuid } from '@/lib/uuid'
import { computed, onMounted, ref } from 'vue'
import { Permission, type ReportCredential, type ReportReceipt } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { reports, useSeries, useAction } from './reports'

export function useConnectors() {
  const action = useAction(),
    choices = useSeries(action),
    { hasPermission } = usePermissions()
  const canConnect = computed(() => hasPermission(Permission.ApiKeys))
  const key = ref(''),
    name = ref(''),
    label = ref('Claude Duet'),
    destination = ref(''),
    automatic = ref(false),
    days = ref(90)
  const endpoint = window.location.origin + '/api/v1/articles/mcp'
  const connectors = ref<ReportCredential[]>([]),
    issued = ref<ReportCredential & { token: string }>(),
    receipt = ref<ReportReceipt>()
  const existing = computed(() => choices.series.value.some((s) => s.key === key.value))
  function save() {
    return action.run(async () => {
      await reports('series', existing.value ? 'PATCH' : 'POST', { name: name.value, key: key.value })
      destination.value = key.value
      await choices.loadSeries()
      key.value = ''
      name.value = ''
    })
  }
  async function refresh() {
    if (canConnect.value) connectors.value = await reports<ReportCredential[]>('connectors')
  }
  function issue() {
    return action.run(async () => {
      receipt.value = undefined
      issued.value = await reports('connectors', 'POST', {
        name: label.value,
        seriesKey: destination.value || undefined,
        createSeries: !destination.value && automatic.value,
        days: days.value,
      })
      await refresh()
    })
  }
  function dismiss() {
    issued.value = undefined
  }
  function revoke(item: ReportCredential) {
    return action.run(async () => {
      await reports('connectors/' + item.id, 'DELETE')
      if (issued.value?.id === item.id) dismiss()
      await refresh()
    })
  }
  function test() {
    return action.run(async () => {
      if (!issued.value) return
      if (
        issued.value.seriesKey &&
        !window.confirm('Save a test issue dated today in this series? If an issue already exists today, this adds a new edition.')
      )
        return
      const response = await fetch('/api/v1/articles/import', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + issued.value.token },
        body: JSON.stringify({
          deliveryId: createUuid(),
          title: 'Connector test',
          source: issued.value.name,
          format: 'markdown',
          body: '## Test delivery\n\nYour connector can submit reports.',
          seriesKey: issued.value.seriesKey ?? undefined,
          issueDate: issued.value.seriesKey ? new Date().toISOString().slice(0, 10) : undefined,
        }),
      })
      if (!response.ok) throw new Error('Test delivery failed. Check the connector and destination.')
      receipt.value = await response.json()
    })
  }
  onMounted(() =>
    action.run(async () => {
      await Promise.all([choices.loadSeries(), refresh()])
    }),
  )
  return {
    ...action,
    ...choices,
    canConnect,
    key,
    name,
    label,
    destination,
    automatic,
    days,
    endpoint,
    connectors,
    issued,
    receipt,
    existing,
    save,
    issue,
    dismiss,
    revoke,
    test,
  }
}
