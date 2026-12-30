import { BadRequestException, Injectable, HttpException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { REPORT_BYTES, type ReportPreview } from '@bookorbit/types';
import { load } from 'cheerio';
import { safeFetchFollowingRedirects } from '../../common/utils/safe-fetch';
import { readBoundedBytes } from '../../common/utils/bounded-response';
import { checkBody } from './article-import.service';
import type { PreviewDto } from './dto/report.dto';

function checkHop(raw: string) {
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    /(^|\.)(chatgpt\.com|openai\.com|claude\.ai|claude\.com|gemini\.google\.com)\.?$/i.test(url.hostname)
  )
    throw new BadRequestException('Paste the transcript or upload a file. The source link will be retained.');
}
// Only a user-requested public page may fetch its own images. Pasted HTML and connector bodies stay offline.
async function captureImages(content: string, base: string) {
  const $ = load(content, {}, false);
  const origin = new URL(base).origin;
  let remaining = REPORT_BYTES - Buffer.byteLength($.html());
  const signal = AbortSignal.timeout(6000);
  const checkImage = (raw: string) => {
    checkHop(raw);
    if (new URL(raw).origin !== origin) throw new BadRequestException();
  };
  for (const node of $('img[src]').slice(0, 24).toArray()) {
    if (signal.aborted || remaining < 1024) break;
    const src = $(node).attr('src')!;
    if (src.startsWith('data:') || !URL.canParse(src, base)) continue;
    try {
      const res = await safeFetchFollowingRedirects(
        new URL(src, base).href,
        { signal, credentials: 'omit' },
        { maxRedirects: 2, blockLinkLocal: true, checkHop: checkImage },
      );
      const mime = res.headers.get('content-type')?.split(';')[0];
      if (!res.ok || !mime || !['image/png', 'image/jpeg', 'image/gif'].includes(mime)) {
        await res.body?.cancel();
        continue;
      }
      const bytes = await readBoundedBytes(res, Math.min(200000, Math.floor((remaining - 64) * 0.75)));
      const data = 'data:' + mime + ';base64,' + bytes.toString('base64');
      $(node).attr('src', data);
      remaining -= data.length;
    } catch {
      continue;
    }
  }
  return $.html();
}
@Injectable()
export class ReportRenderService {
  private active = 0;
  async preview(dto: PreviewDto): Promise<ReportPreview> {
    if (dto.body !== undefined) return this.render(dto);
    if (!dto.sourceUrl) throw new BadRequestException('Paste text or enter a public article URL');
    checkHop(dto.sourceUrl);
    try {
      const response = await safeFetchFollowingRedirects(
        dto.sourceUrl,
        { signal: AbortSignal.timeout(8000), credentials: 'omit' },
        { maxRedirects: 4, blockLinkLocal: true, checkHop },
      );
      if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        throw new BadRequestException();
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedBytes(response, 1024 * 1024));
      const dom = new JSDOM(text, { url: response.url || dto.sourceUrl });
      try {
        const doc = dom.window.document;
        if (doc.querySelector('input[type=password]')) throw new BadRequestException();
        const page = new Readability(doc, { maxElemsToParse: 20000, charThreshold: 120 }).parse();
        if (!page?.content || !page.textContent?.trim() || page.textContent.trim().length < 120) throw new BadRequestException();
        const body = await captureImages(page.content, response.url || dto.sourceUrl);
        return {
          ...(await this.render({ format: 'html', body, sourceUrl: dto.sourceUrl })),
          title: page.title?.slice(0, 300),
          body,
          format: 'html',
        };
      } finally {
        dom.window.close();
      }
    } catch {
      throw new BadRequestException('Could not extract a public article. Paste the content or upload a file.');
    }
  }
  async render(dto: PreviewDto): Promise<ReportPreview> {
    if (!dto.body || !dto.format) throw new BadRequestException('Choose a format and provide article text');
    checkBody(dto.body);
    if (this.active >= 3) throw new HttpException('Please retry shortly', 429);
    this.active++;
    try {
      return await new Promise<ReportPreview>((resolve, reject) => {
        const asset = join(__dirname, 'render-report.mjs');
        const worker = new Worker(existsSync(asset) ? asset : join(__dirname, '../../src/modules/articles/render-report.mjs'), {
          workerData: { body: dto.body, format: dto.format, sourceUrl: dto.sourceUrl },
          resourceLimits: { maxOldGenerationSizeMb: 192 },
          env: {},
          execArgv: [],
        });
        const end = () => {
          clearTimeout(timer);
          void worker.terminate();
        };
        const fail = () => {
          end();
          reject(new BadRequestException('Article is empty or too complex. Try a smaller document.'));
        };
        const timer = setTimeout(fail, 20000);
        worker.once('error', fail);
        worker.once('message', (result: ReportPreview | null) => {
          if (!result) return fail();
          end();
          resolve(result);
        });
      });
    } finally {
      this.active--;
    }
  }
}
