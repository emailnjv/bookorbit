import { computed, onMounted, onUnmounted, ref, reactive } from 'vue'
import { Permission, type ArticlePage, type WallabagLogin } from '@bookorbit/types'
import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'

export class SelectionExpired extends Error {}
export async function request(path: string, method = 'GET', payload?: unknown) {
  const result = await api('/api/v1/wallabag/' + path, {
    method,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  })
  if (!result.ok) {
    if (result.status === 404 && (path.startsWith('selections/') || path === 'browse')) {
      throw new SelectionExpired('Selection expired. Select articles again.')
    }
    const message = (await result.json().catch(() => null))?.message
    throw new Error(Array.isArray(message) ? message.join(', ') : message || 'Could not reach Wallabag.')
  }
  return result
}
export function useArticles() {
  const { hasPermission } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.WallabagSync))
  const status = ref<ArticlePage['status']>()
  const busy = ref(false),
    error = ref('')
  const login = reactive<WallabagLogin>({ url: '', username: '', password: '', clientId: '', clientSecret: '' })
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let generation = 0
  async function refresh() {
    if (!allowed.value || disposed) return
    const token = ++generation
    clearTimeout(timer)
    try {
      const result = (await (await request('status')).json()) as Pick<ArticlePage, 'status'>
      if (disposed || token !== generation) return
      status.value = result.status
      error.value = ''
    } catch (err) {
      if (token === generation) error.value = err instanceof Error ? err.message : 'Could not check sync status'
    } finally {
      if (!disposed && token === generation && status.value) {
        const { running, paused, jobs } = status.value
        timer = setTimeout(refresh, running || (!paused && (jobs?.queued || jobs?.running)) ? 3000 : 60000)
      }
    }
  }
  async function run(path: string, body?: unknown) {
    if (busy.value || !allowed.value) return
    busy.value = true
    error.value = ''
    try {
      await request(path, 'POST', body)
      await refresh()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Wallabag request failed'
    } finally {
      busy.value = false
    }
  }
  async function connect() {
    try {
      await run('connect', login)
    } finally {
      login.password = ''
      login.clientSecret = ''
    }
  }
  function sync() {
    return run('sync')
  }
  function toggleJobs() {
    return run('jobs', { action: status.value?.paused ? 'resume' : 'pause' })
  }
  function retryJobs() {
    return run('jobs', { action: 'retry' })
  }
  onMounted(refresh)
  onUnmounted(() => {
    disposed = true
    clearTimeout(timer)
  })
  return { allowed, busy, error, status, login, refresh, connect, sync, toggleJobs, retryJobs }
}
