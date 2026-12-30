<script setup lang="ts">
import { useRoute } from 'vue-router'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import ReportLibrary from '../articles/ReportLibrary.vue'
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import ArticleLibrary from './ArticleLibrary.vue'
import { useArticles } from './composables/useArticles'
defineProps<{ settings?: boolean }>()
const { hasPermission, isDemoRestrictedAccount } = usePermissions()
const route = useRoute()
const { allowed, busy, error, status, login, connect, sync, toggleJobs, retryJobs, refresh } = useArticles()
const field = 'rounded-lg border bg-background p-2 text-sm'
const primary = 'rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50'
</script>
<template>
  <ReportLibrary
    v-if="!settings && hasPermission(Permission.ArticleImport) && !isDemoRestrictedAccount && (!allowed || route.query.view !== 'wallabag')"
    :key="route.fullPath"
    :wallabag="allowed"
  />
  <div v-else class="flex h-full min-h-0 w-full flex-col">
    <RouterLink
      v-if="!settings && hasPermission(Permission.ArticleImport) && !isDemoRestrictedAccount"
      :to="{ name: 'articles' }"
      class="px-4 py-2 text-sm text-primary"
      >All articles</RouterLink
    >
    <p v-if="!allowed" class="p-6" role="alert">You need Wallabag sync permission to use Articles.</p>
    <template v-else>
      <p v-if="error" role="alert" class="mb-2 text-destructive">{{ error }} <button class="underline" @click="refresh">Retry</button></p>
      <p v-if="status === undefined && !error" class="p-4 text-muted-foreground" role="status">Loading Articles…</p>
      <section v-else-if="status !== undefined && (settings || !status)" class="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-6">
        <header class="flex items-center justify-between">
          <h1 class="text-2xl font-semibold">{{ settings ? 'Wallabag' : 'Articles' }}</h1>
          <RouterLink v-if="status" class="text-sm text-primary" :to="{ name: 'articles' }">Open articles</RouterLink>
        </header>
        <div v-if="status" class="space-y-2 rounded-lg border bg-card p-4 text-sm">
          <p class="break-all">{{ status.url }}</p>
          <p>{{ status.running ? 'Syncing…' : 'Syncs every 15 minutes' }}</p>
          <p v-if="status.error" role="alert">{{ status.error }}</p>
          <button :disabled="busy || status.running" :class="primary" @click="sync">Sync now</button>
        </div>
        <form class="grid max-w-xl gap-4" @submit.prevent="connect">
          <h2 class="text-lg font-semibold">{{ status ? 'Reconnect your account' : 'Connect Wallabag' }}</h2>
          <p class="text-sm text-muted-foreground">
            Use the API client credentials from your Wallabag account. All saved articles will be converted to EPUB. Unread articles will sync to
            Kobo.
          </p>
          <label class="grid gap-1"
            >Wallabag URL<input v-model.trim="login.url" :class="field" type="url" placeholder="https://wallabag.example.org" required
          /></label>
          <label class="grid gap-1">Client ID<input v-model.trim="login.clientId" :class="field" required /></label>
          <label class="grid gap-1"
            >Client secret<input v-model="login.clientSecret" :class="field" type="text" class="input-secret" v-bind="SECRET_INPUT_ATTRS" required
          /></label>
          <label class="grid gap-1">Username<input v-model.trim="login.username" :class="field" autocomplete="username" required /></label>
          <label class="grid gap-1"
            >Password<input v-model="login.password" :class="field" type="text" class="input-secret" v-bind="SECRET_INPUT_ATTRS" required
          /></label>
          <button :class="primary" :disabled="busy || status?.running">Connect and sync</button>
        </form>
      </section>
      <ArticleLibrary
        v-else-if="status"
        :status="status"
        :busy="busy"
        @sync="sync"
        @toggle-jobs="toggleJobs"
        @retry-jobs="retryJobs"
        @refresh="refresh"
      />
    </template>
  </div>
</template>
