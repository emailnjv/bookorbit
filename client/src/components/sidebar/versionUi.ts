import { DEFAULT_GITHUB_RELEASES_REPO } from '@bookorbit/types'

export type SidebarVersionUi = {
  currentLabel: string
  currentHref: string | null
  /** Shows the external release arrow beside the current version. */
  showUpdate: boolean
  updateVersionLabel: string
  updateHref: string
}

function isVersionTag(value: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(value)
}

function extractSha(value: string): string | null {
  const match = value.match(/^(?:sha-)?([0-9a-f]{7,40})$/i)
  return match ? (match[1] ?? null) : null
}

function normalizeVersionLabel(value: string): string {
  const normalized = value.trim()
  if (!normalized) return ''
  const sha = extractSha(normalized)
  if (sha) return `sha-${sha.slice(0, 12)}`
  return normalized
}

export function buildSidebarVersionUi(
  version: string,
  updateAvailable: boolean | null,
  latestVersion: string | null,
  repo = DEFAULT_GITHUB_RELEASES_REPO,
): SidebarVersionUi {
  const base = `https://github.com/${repo}`
  const currentRaw = version.trim()
  const latestRaw = (latestVersion ?? '').trim()
  const currentIsTag = isVersionTag(currentRaw)
  const currentSha = extractSha(currentRaw)
  const currentLabelBase = normalizeVersionLabel(currentRaw)
  const showUpdate = Boolean(updateAvailable && latestRaw && currentLabelBase && currentIsTag)

  return {
    currentLabel: currentLabelBase,
    currentHref: currentIsTag ? `${base}/releases/tag/${currentRaw}` : currentSha ? `${base}/commit/${currentSha}` : null,
    showUpdate,
    updateVersionLabel: normalizeVersionLabel(latestRaw),
    updateHref: isVersionTag(latestRaw) ? `${base}/releases/tag/${latestRaw}` : `${base}/releases/latest`,
  }
}
