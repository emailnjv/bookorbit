import { BadGatewayException, BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { ArticleState, WallabagLogin } from '@bookorbit/types';
import { appConfig } from '../../config/config';
import { safeFetch } from '../../common/utils/safe-fetch';
import { encryptAesGcm, decryptAesGcm, parseAesGcmKey } from '../../common/secrets/aes-gcm-secret';

export interface Entry {
  preview_picture?: string | null;
  published_by?: string[] | string | null;
  published_at?: string | null;
  domain_name?: string | null;
  language?: string | null;
  id: number;
  title: string | null;
  content: string | null;
  url: string;
  is_archived: number | boolean;
  is_starred: number | boolean;
  tags: { id: number; label: string }[];
}
interface Token {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}
interface Session {
  client_id: string;
  client_secret: string;
  refresh_token: string;
  access_token: string;
  expires: number;
}
async function request<T>(url: string, allowPrivate: boolean, token?: string, method = 'GET', fields?: Record<string, string>, allowMissing = false) {
  const response = await safeFetch(
    url,
    {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: fields ? new URLSearchParams(fields) : undefined,
    },
    { pinResolvedAddress: true, allowPrivate, blockLinkLocal: true },
  );
  if (allowMissing && response.status === 404 && response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    return null;
  }
  if (response.status === 204 && method !== 'GET') return null;
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new BadGatewayException('Wallabag request failed (' + response.status + ')');
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 32 * 1024 * 1024) throw new BadGatewayException('Wallabag response too large');
    parts.push(chunk);
  }
  if (method !== 'GET' && token) return null;
  return JSON.parse(Buffer.concat(parts).toString()) as T;
}
export function remoteState(entry: Entry): ArticleState {
  return { archived: Boolean(entry.is_archived), favorite: Boolean(entry.is_starred), tags: entry.tags.map((t) => t.label).sort() };
}
export function mergeState(base: ArticleState, local: ArticleState, remote: ArticleState): ArticleState {
  const tags = new Set([...base.tags, ...local.tags, ...remote.tags]);
  return {
    archived: remote.archived === base.archived ? local.archived : remote.archived,
    favorite: remote.favorite === base.favorite ? local.favorite : remote.favorite,
    tags: [...tags].filter((t) => (remote.tags.includes(t) === base.tags.includes(t) ? local.tags.includes(t) : remote.tags.includes(t))).sort(),
  };
}
@Injectable()
export class WallabagClientService {
  constructor(@Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>) {}
  private key() {
    const key = parseAesGcmKey(this.config.wallabagKey);
    if (!key) throw new ServiceUnavailableException('Configure WALLABAG_ENCRYPTION_KEY before connecting');
    return key;
  }
  private async authorize(url: string, client_id: string, client_secret: string, grant: Record<string, string>) {
    const response = await request<Token>(url + '/oauth/v2/token', url === this.config.wallabagPrivateUrl, undefined, 'POST', {
      client_id,
      client_secret,
      ...grant,
    });
    if (!response?.access_token || !response.refresh_token) throw new BadGatewayException('Wallabag authentication failed');
    return {
      client_id,
      client_secret,
      access_token: response.access_token,
      refresh_token: response.refresh_token,
      expires: Date.now() + response.expires_in * 1000,
    };
  }
  async connect(dto: WallabagLogin) {
    const key = this.key(),
      target = new URL(dto.url);
    if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash)
      throw new BadRequestException('Use the HTTPS base URL of Wallabag');
    const url = target.href.replace(/\/+$/, '');
    const session = await this.authorize(url, dto.clientId, dto.clientSecret, {
      grant_type: 'password',
      username: dto.username,
      password: dto.password,
    });
    const user = await request<{ id: number }>(url + '/api/user.json', url === this.config.wallabagPrivateUrl, session.access_token);
    if (!user?.id) throw new BadGatewayException('Cannot identify Wallabag account');
    return { url, remoteUser: String(user.id), credentials: encryptAesGcm(key, JSON.stringify(session)) };
  }
  open(url: string, credentials: string, save: (value: string) => Promise<void>) {
    const key = this.key();
    let session = JSON.parse(decryptAesGcm(key, credentials)) as Session;
    const call = async <T>(path: string, method = 'GET', fields?: Record<string, string>, missing = false) => {
      if (session.expires < Date.now() + 60000) {
        session = await this.authorize(url, session.client_id, session.client_secret, {
          grant_type: 'refresh_token',
          refresh_token: session.refresh_token,
        });
        await save(encryptAesGcm(key, JSON.stringify(session)));
      }
      return request<T>(url + '/api/entries' + path, url === this.config.wallabagPrivateUrl, session.access_token, method, fields, missing);
    };
    return {
      page: async (page: number, since: number) => {
        const data = await call<{ pages: number; total: number; _embedded: { items: Entry[] } }>(
          `.json?sort=created&order=asc&perPage=10&page=${page}&since=${since}`,
        );
        if (!data || !Array.isArray(data._embedded?.items) || !Number.isInteger(data.pages) || !Number.isInteger(data.total))
          throw new BadGatewayException('Invalid Wallabag page');
        return data;
      },
      get: (id: number) => call<Entry>('/' + id + '.json', 'GET', undefined, true),
      update: async (entry: Entry, state: ArticleState) => {
        const before = remoteState(entry),
          path = '/' + entry.id;
        const fields: Record<string, string> = {};
        if (before.archived !== state.archived) fields.archive = state.archived ? '1' : '0';
        if (before.favorite !== state.favorite) fields.starred = state.favorite ? '1' : '0';
        if (Object.keys(fields).length) await call(path + '.json', 'PATCH', fields);
        const added = state.tags.filter((t) => !before.tags.includes(t));
        if (added.length) await call(path + '/tags.json', 'POST', { tags: added.join(',') });
        for (const t of entry.tags) if (!state.tags.includes(t.label)) await call(path + '/tags/' + t.id + '.json', 'DELETE');
      },
    };
  }
}
