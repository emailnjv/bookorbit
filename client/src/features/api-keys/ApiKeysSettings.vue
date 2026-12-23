<script setup lang="ts">
import { api } from '@/lib/api'
import { Permission } from '@bookorbit/types'
import { computed, onMounted, ref } from 'vue'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useLibraries } from '@/features/library/composables/useLibraries'
import ApiKeyManager from './components/ApiKeyManager.vue'

const articleId = ref<number>()
const { isSuperuser, userPermissions, hasPermission } = usePermissions()
const { libraries, fetchLibraries } = useLibraries()

const libraryOptions = computed(() => {
  const items = libraries.value.map((library) => ({ id: library.id, name: library.name }))
  if (articleId.value && !items.some((x) => x.id === articleId.value)) items.push({ id: articleId.value, name: 'My Wallabag articles' })
  return items
})

onMounted(() => {
  void fetchLibraries()
  if (hasPermission(Permission.WallabagSync))
    void api('/api/v1/wallabag/access')
      .then(async (res) => {
        if (res.ok) articleId.value = (await res.json()).libraryId
      })
      .catch(() => undefined)
})
</script>

<template>
  <ApiKeyManager :owner-is-superuser="isSuperuser" :owner-permissions="userPermissions" :libraries="libraryOptions" />
</template>
