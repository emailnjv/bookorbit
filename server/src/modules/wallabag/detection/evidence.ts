import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { load } from 'cheerio';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import sharp from 'sharp';
import type { ArticleEvidence } from '@bookorbit/types';
import { safeFetch } from '../../../common/utils/safe-fetch';
import { detectorVersion, maxCreditLength } from './byline';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const credit = /^(?:by|author(?:s)?|written by|reported by|posted by|words by|por|par|von)\s*[:：]?\s+/i;
const maxMarkup = 2 * 1024 * 1024;

function headerAuthors(text: string) {
  const lines = text.slice(0, 8192).split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*authors?:\s*\S/i.test(line));
  if (start < 0) return;
  const authors = [lines[start].replace(/^\s*authors?:\s*/i, '')];
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+\S/.test(line) || /^\s*[\w -]+:/.test(line)) break;
    authors.push(line.trim());
  }
  // Proposal headers often put a private email address after every name.
  return authors
    .map((s) => s.replace(/\s*<[^<>\s]+@[^<>\s]+>/g, '').trim())
    .filter(Boolean)
    .join('; ');
}

// Static parsing only. Never resolve an embedded URL or render untrusted markup.
export function extractEvidence(html: string, source: ArticleEvidence['source']) {
  const $ = load(html.slice(0, maxMarkup));
  $('script,style,form,iframe,object,noscript,template,svg,math,embed').remove();
  const sourceImages = $('img').toArray();
  $('nav,footer,aside,[hidden],[aria-hidden="true"]').remove();
  const excerpts = new Set<string>();
  const add = (s: string, limit = 200) => {
    const value = clean(s);
    if (value.length && value.length <= limit && excerpts.size < 4) excerpts.add(value);
  };
  $('tr').each((_, el) => {
    const cells = $(el).children('th,td');
    if (cells.length !== 2 || cells.find('table').length) return;
    const label = clean(cells.first().text()).match(/^(authors?)\s*[:：]?$/i);
    if (!label) return;
    const value = clean(cells.last().text());
    if (value) add(label[1] + ': ' + value, maxCreditLength);
  });
  $('pre')
    .slice(0, 3)
    .each((_, el) => {
      const names = headerAuthors($(el).text());
      if (names) add('Authors: ' + names, maxCreditLength);
    });
  $('meta[name="author"],meta[property="article:author"]').each((_, el) => {
    const name = $(el).attr('content');
    if (name && !/^https?:/i.test(name)) add('Author: ' + name, maxCreditLength);
  });
  $('[rel~="author"],[itemprop="author"],.byline,.author,[class*="byline"],.author-name,.blog-author__bio :header').each((_, el) => {
    if ($(el).is('.site-title')) return;
    const value = clean($(el).text());
    if (value) add(credit.test(value) ? value : 'Author: ' + value, maxCreditLength);
  });
  let paragraph = '';
  $('p,h2,h3,small,span,address,div').each((_, el) => {
    const node = $(el);
    if (el.name === 'div' && node.children().length) return;
    const value = clean(node.text());
    if (!value || value.startsWith('http')) return;
    if (credit.test(value)) add(value, /^authors?\s*[:：]/i.test(value) ? maxCreditLength : 200);
    else if (
      !paragraph &&
      el.name === 'p' &&
      !node.closest('.byline,.author,[rel~="author"],[itemprop="author"]').length &&
      !excerpts.has('Author: ' + value)
    )
      paragraph = value.slice(0, 600);
  });
  const image = $('img')
    .toArray()
    .find((el) => {
      const node = $(el);
      return /byline|author credit|written by/i.test(node.attr('alt') ?? '') || node.closest('.byline,[class*="byline"]').length > 0;
    });
  const evidence: ArticleEvidence = { detectorVersion, source, paragraph, excerpts: [...excerpts] };
  return { evidence, image: image ? $(image).attr('src') : undefined, imageIndex: image ? sourceImages.indexOf(image) : -1 };
}

export async function cropCredit(bytes: Buffer) {
  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'error' });
  const { width, height, format } = await image.metadata();
  if (!width || !height || width < 90 || height < 20 || !['jpeg', 'png', 'webp', 'gif'].includes(format ?? '')) return;
  const data = await image
    .extract({ top: 0, left: 0, width, height: Math.min(height, Math.ceil(width / 3), 320) })
    .resize({ width: 1024, withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return data.length <= 150000 ? data.toString('base64') : undefined;
}

export async function savedEvidence(html: string, path: string | null): Promise<ArticleEvidence> {
  const parsed = extractEvidence(html, 'saved');
  const inline = parsed.image?.match(/^data:image\/(?:png|jpeg|webp|gif);base64,([a-zA-Z0-9+/=]+)$/);
  if (inline) {
    parsed.evidence.crop = await cropCredit(Buffer.from(inline[1], 'base64')).catch(() => undefined);
    return parsed.evidence;
  }
  if (!path || (html && !parsed.image)) return parsed.evidence;
  const info = await stat(path).catch(() => null);
  if (!info || info.size > 48 * 1024 * 1024) return parsed.evidence;
  const zip = new ZipReader(new Uint8ArrayReader(await readFile(path)), { useWebWorkers: false });
  try {
    const files = await zip.getEntries();
    const get = async (name: string, limit: number) => {
      const f = files.find((item) => item.filename === name);
      if (!f || f.directory || f.encrypted || f.uncompressedSize > limit) return;
      return Buffer.from(await f.getData(new Uint8ArrayWriter(), { checkSignature: true }));
    };
    const doc = await get('article.xhtml', maxMarkup);
    if (!doc) return parsed.evidence;
    const embedded = extractEvidence(doc.toString(), 'saved');
    const evidence = html ? parsed.evidence : embedded.evidence;
    // Older EPUBs strip byline classes but retain the original image ordinal in the filename.
    const fallback =
      parsed.imageIndex >= 0
        ? files.find((f) => ['jpeg', 'png', 'gif'].some((ext) => f.filename === 'img' + parsed.imageIndex + '.' + ext))?.filename
        : undefined;
    const image = embedded.image ?? fallback;
    if (image && !image.includes('..') && !image.includes(':')) {
      const bytes = await get(image, 4 * 1024 * 1024);
      if (bytes) evidence.crop = await cropCredit(bytes);
    }
    return evidence;
  } catch {
    return parsed.evidence;
  } finally {
    await zip.close();
  }
}

// Called only in the explicit webpage POST. A resumed AI job sees the saved evidence only.
export async function webpageEvidence(value: string | null | undefined) {
  if (!value || !URL.canParse(value)) throw new BadRequestException('No original webpage is available');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new BadRequestException('Invalid article address');
  try {
    const response = await safeFetch(
      url.href,
      { redirect: 'error', credentials: 'omit', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(10000) },
      { pinResolvedAddress: true, allowPrivate: false, blockLinkLocal: true },
    );
    if (!response.ok || !response.body || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      throw new Error();
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxMarkup) break;
      chunks.push(Buffer.from(chunk));
    }
    return extractEvidence(Buffer.concat(chunks).toString(), 'webpage').evidence;
  } catch {
    throw new BadGatewayException('Could not read the original webpage safely. No automatic retry was scheduled.');
  }
}

export function evidenceKey(userId: number, bookId: number, evidence: ArticleEvidence) {
  return createHash('sha256')
    .update(JSON.stringify([userId, bookId, evidence.source, evidence.paragraph, evidence.excerpts, evidence.crop ?? null]))
    .digest('hex');
}
