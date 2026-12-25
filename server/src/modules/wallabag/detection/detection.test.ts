import { it, expect, vi, describe } from 'vitest';
import sharp from 'sharp';
import { Permission } from '@bookorbit/types';
import type { RequestUser } from '../../../common/types/request-user';
import { extractEvidence, cropCredit, evidenceKey, savedEvidence, webpageEvidence } from './evidence';
import { ArticleAuthorFeature, detectionRequest, validateCredit } from './article-author.feature';
import { ArticleDetectionService } from './article-detection.service';
import { eligible } from './detection.repository';

const u = { id: 5, active: true, permissions: [Permission.WallabagSync] } as RequestUser;
const html = '<h1>Title</h1><p class="byline">By Ana Smith</p><p>Someone else is Jo Black.</p><p>Secret body</p><script>Secret code</script>';
const evidence = extractEvidence(html, 'saved').evidence;
const names = [
  'Vitalik Buterin',
  'lightclient',
  'Felix Lange',
  'Yoav Weiss',
  'Alex Forshtat',
  'Dror Tirosh',
  'Shahaf Nacson',
  'Derek Chiang',
  'Toni Wahrstätter',
  'Stavros Vlachakis',
  'Thomas Thiery',
];
const handles = [
  'vbuterin',
  'lightclient',
  'fjl',
  'yoavw',
  'forshtat',
  'drortirosh',
  'shahafn',
  'derekchiang',
  'nerolation',
  'svlachakis',
  'soispoke',
];
const authors = names.map((name, i) => `${name}&nbsp;(<a href="https://github.com/${handles[i]}">@${handles[i]}</a>)`).join(', ');
const credit = 'Authors: ' + names.map((name, i) => `${name} (@${handles[i]})`).join(', ');
const preamble = `<table><tr><th scope="row">Authors</th><td>${authors}</td></tr><tr><th>Created</th><td>2026-01-29</td></tr></table>`;

describe('byline evidence', () => {
  it('reads all 11 EIP-8141 authors in order from the original page and a saved copy', async () => {
    const header = '<header><a class="site-title" rel="author" href="/">Ethereum Improvement Proposals</a></header>';
    for (const row of [
      extractEvidence(header + preamble, 'webpage').evidence,
      await savedEvidence(preamble.replace('<th scope="row">Authors</th>', '<td><strong>Authors:</strong></td>'), null),
    ]) {
      expect(row.excerpts).toEqual([credit]);
      const req = detectionRequest(row);
      expect(JSON.parse(req.user).excerpts).toEqual([{ number: 1, text: credit }]);
      expect(req.maxOutputTokens).toBeGreaterThan(512);
      expect(validateCredit({ names: ['vbuterin'], excerpt: 1, imageCredit: '' }, row).names).toEqual([]);
      expect(validateCredit({ names: [...names].reverse(), excerpt: 1, imageCredit: '' }, row).names).toEqual([]);
      expect(validateCredit({ excerpt: 1, imageCredit: '', names }, row)).toEqual({ names, credit });
    }
  });
  it('keeps multiline proposal credits without email addresses or adjacent fields', () => {
    const header =
      '<pre><code>Title: Sample\nAuthors: Ana Ng &lt;ana@example.org&gt;\n         river &lt;river@example.org&gt;\n  Created: 2026</code></pre>';
    const row = extractEvidence(header + '<div class="blog-author__bio"><h5>Li Smith</h5><p>Other names</p></div>', 'saved').evidence;
    expect(row.excerpts).toEqual(['Authors: Ana Ng; river', 'Author: Li Smith']);
    expect(validateCredit({ names: ['Li Smith'], excerpt: 2, imageCredit: '' }, row)).toEqual({ names: ['Li Smith'], credit: 'Author: Li Smith' });
    expect(validateCredit({ names: ['Li Smith'], excerpt: 1, imageCredit: '' }, row).names).toEqual([]);
  });
  it('excludes unrelated or hidden table values', () => {
    const row = extractEvidence(
      '<table><tr><th>Authors</th><td>Alex (@alex), Jo Smith</td></tr><tr><th>Reviewers</th><td>Chris (@chris)</td></tr></table>' +
        '<aside>' +
        preamble +
        '</aside><p>Mentions Jo (@jo)</p>',
      'saved',
    ).evidence;
    expect(row.excerpts).toEqual(['Authors: Alex (@alex), Jo Smith']);
    expect(validateCredit({ names, excerpt: 1, imageCredit: '' }, row).names).toEqual([]);
  });
  it('does not truncate oversized lists into partial suggestions', () => {
    const many = Array.from({ length: 31 }, (_, i) => 'Person' + i);
    const line = 'Authors: ' + many.map((name) => name + ' (@' + name + ')').join(', ');
    expect(validateCredit({ names: many, excerpt: 1, imageCredit: '' }, { ...evidence, excerpts: [line] }).names).toEqual([]);
    expect(extractEvidence(preamble.replace(authors, 'a'.repeat(4096)), 'saved').evidence.excerpts).toEqual([]);
  });
  it('keeps only explicit credit and first paragraph, excluding the document body', () => {
    const req = detectionRequest(evidence);
    expect(JSON.parse(req.user)).toEqual({ paragraph: 'Someone else is Jo Black.', excerpts: [{ number: 1, text: 'By Ana Smith' }] });
    expect(req.user).not.toContain('Secret');
    expect(validateCredit({ excerpt: 1, names: ['Ana Smith'], imageCredit: '' }, evidence).names).toEqual(['Ana Smith']);
    expect(validateCredit({ excerpt: 2, names: ['Jo Black'], imageCredit: '' }, evidence).names).toEqual([]);
    expect(validateCredit({ excerpt: 1, names: ['Jo Black'], imageCredit: '' }, evidence).names).toEqual([]);
  });
  it('ignores script and image URLs during saved scans and does not invent credits', async () => {
    const row = await savedEvidence('<script>By Sid</script><p>Jo Black writes about writing.</p><img src="https://example.invalid/img.jpg">', null);
    expect(row.excerpts).toEqual([]);
    expect(row.crop).toBeUndefined();
    expect(validateCredit({ excerpt: 0, imageCredit: 'Jo Black', names: ['Jo Black'] }, row).names).toEqual([]);
  });
  it('uses a cropped inline JPEG for image-only evidence', async () => {
    const png = await sharp({ create: { width: 900, height: 900, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    const crop = await cropCredit(png);
    expect(crop).toBeTruthy();
    const embedded = await savedEvidence('<img alt="Author credit" src="data:image/png;base64,' + png.toString('base64') + '">', null);
    expect(embedded.crop).toBe(crop);
    const unrelated = await savedEvidence('<img alt="Advertisement" src="data:image/png;base64,' + png.toString('base64') + '">', null);
    expect(unrelated.crop).toBeUndefined();
    const image = detectionRequest({ ...evidence, crop }).images![0];
    const meta = await sharp(Buffer.from(image.data, 'base64')).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 900, height: 300 });
    expect(validateCredit({ excerpt: 0, imageCredit: 'By Amy Ng', names: ['Amy Ng'] }, { ...evidence, crop }).names).toEqual(['Amy Ng']);
  });
  it('rejects non-website sources before a request', async () => {
    await expect(webpageEvidence('file:///unavailable')).rejects.toThrow('Invalid article address');
    await expect(webpageEvidence('https://person@example.invalid')).rejects.toThrow('Invalid article address');
  });
  it('isolates evidence by user, article and origin', () => {
    const key = evidenceKey(1, 2, evidence);
    expect(evidenceKey(2, 2, evidence)).not.toBe(key);
    expect(evidenceKey(1, 3, evidence)).not.toBe(key);
    expect(evidenceKey(1, 2, { ...evidence, source: 'webpage' })).not.toBe(key);
  });
});

describe('delayed scans', () => {
  it('requires a live owner and excludes keys and revoked accounts', () => {
    expect(eligible(u)).toBe(true);
    expect(eligible({ ...u, permissions: [] })).toBe(false);
    expect(eligible({ ...u, active: false })).toBe(false);
    expect(eligible({ ...u, credential: { kind: 'api_key' } as never })).toBe(false);
  });
  it('does not resubmit rejected evidence on import', async () => {
    const jobs = { request: vi.fn() };
    const repo = {
      owner: () => Promise.resolve(u),
      missing: () => Promise.resolve({ digest: 'd' }),
      record: () => Promise.resolve({ digest: 'd', state: 'rejected' }),
    };
    await new ArticleDetectionService(repo as never, jobs as never).enqueue(u.id, 1, html);
    expect(jobs.request).not.toHaveBeenCalled();
  });
  it('uses the same subject for repeated triggers and never puts text in the job reference', async () => {
    const jobs = { request: vi.fn() };
    const repo = {
      owner: () => Promise.resolve(u),
      missing: () => Promise.resolve({ digest: 'd', html }),
      record: () => Promise.resolve(null),
      put: () => Promise.resolve(true),
    };
    const service = new ArticleDetectionService(repo as never, jobs as never);
    await service.enqueue(u.id, 1, html);
    await service.scan(u, 1, 'saved');
    expect(jobs.request.mock.calls[0][0].subjectRef).toEqual({ userId: 5, bookId: 1, key: evidenceKey(5, 1, evidence) });
    expect(jobs.request.mock.calls[1][0].subjectRef).toEqual(jobs.request.mock.calls[0][0].subjectRef);
  });
  it('refuses a changed article before the provider call and excludes other users', async () => {
    const repo = {
      owner: () => Promise.resolve(u),
      missing: () => Promise.resolve(undefined),
      record: () => Promise.resolve({ state: 'queued', digest: 'old', key: 'abc' }),
    };
    const feature = new ArticleAuthorFeature(repo as never, {} as never);
    const complete = vi.fn();
    const ref = { userId: 5, bookId: 1, key: 'abc' };
    expect(await feature.canReach({ ...u, id: 6 }, ref)).toBe(false);
    await expect(
      feature.steps[0].run({ job: { subjectRef: ref }, subject: { userId: 5, evidence }, complete } as never, { id: 'credit' }),
    ).rejects.toThrow('source-changed');
    expect(complete).not.toHaveBeenCalled();
  });
});
