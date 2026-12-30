import { BadRequestException, HttpException, PayloadTooLargeException } from '@nestjs/common';
import { open } from 'node:fs/promises';
import type { DictionaryProgress } from '@bookorbit/types';
import { safeFetch } from '../../common/utils/safe-fetch';
import { archiveLimit } from './stardict-archive';

export function dictionaryUrl(raw: string) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || url.port || url.href.length > 2048)
    throw new BadRequestException('Use a public HTTPS dictionary link without credentials, a custom port or a fragment.');
  return url.href;
}
async function request(url: string, method: 'GET' | 'HEAD') {
  const signal = AbortSignal.timeout(method === 'HEAD' ? 15000 : 180000);
  for (let redirects = 0; redirects <= 4; redirects++) {
    try {
      const response = await safeFetch(
        dictionaryUrl(url),
        { method, signal, headers: { 'Accept-Encoding': 'identity' } },
        { pinResolvedAddress: true, blockLinkLocal: true },
      );
      if (response.status === 200) return response;
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || ![301, 302, 303, 307, 308].includes(response.status))
        throw new BadRequestException('Dictionary host returned HTTP ' + response.status + '.');
      url = new URL(location, url).href;
    } catch (error) {
      if (error instanceof HttpException && error.message.startsWith('Dictionary host returned HTTP')) throw error;
      throw new BadRequestException('Cannot reach this dictionary. Check that the URL and all redirects use public HTTPS.');
    }
  }
  throw new BadRequestException('Too many dictionary redirects.');
}
function validator(response: Response) {
  const marker = response.headers.get('etag') || response.headers.get('last-modified');
  return marker && marker.length <= 512 ? marker : undefined;
}
export async function checkDownload(url: string, previous?: string) {
  const response = await request(url, 'HEAD');
  const current = validator(response);
  if (!current || !previous) throw new BadRequestException('The publisher did not provide comparable ETag or Last-Modified headers.');
  return current !== previous;
}
export async function downloadDictionary(url: string, path: string, update: (progress: DictionaryProgress) => Promise<void>) {
  const response = await request(url, 'GET');
  if (!response.body) throw new BadRequestException('The dictionary download was empty.');
  const total = Number(response.headers.get('content-length')) || undefined;
  const limit = new PayloadTooLargeException('Dictionary ZIP exceeds 256 MiB.');
  if (total && total > archiveLimit) {
    await response.body.cancel();
    throw limit;
  }
  const reader = response.body.getReader();
  let completed = 0,
    reported = 0;
  try {
    const file = await open(path, 'wx', 0o600);
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        completed += value.byteLength;
        if (completed > archiveLimit) throw limit;
        await file.writeFile(value);
        if (Date.now() - reported > 750) {
          await update({ phase: 'Downloading', completed, total });
          reported = Date.now();
        }
      }
    } finally {
      await file.close();
    }
    if (!completed || (total && total !== completed)) throw new BadRequestException('Incomplete dictionary download. Retry with a direct ZIP link.');
    return validator(response);
  } catch (e) {
    if (e instanceof HttpException) throw e;
    throw new BadRequestException('Download interrupted. Check the remote file and free disk space.');
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
