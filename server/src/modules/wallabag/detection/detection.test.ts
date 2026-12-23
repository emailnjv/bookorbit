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

describe('byline evidence', () => {
  it('keeps only explicit credit and first paragraph, excluding the document body', () => {
    const req = detectionRequest(evidence);
    expect(JSON.parse(req.user)).toEqual({ paragraph: 'Someone else is Jo Black.', excerpts: ['By Ana Smith'] });
    expect(req.user).not.toContain('Secret');
    expect(validateCredit({ credit: 'By Ana Smith', names: ['Ana Smith'], image: false }, evidence).names).toEqual(['Ana Smith']);
    expect(validateCredit({ credit: 'Someone else is Jo Black.', names: ['Jo Black'], image: false }, evidence).names).toEqual([]);
    expect(validateCredit({ credit: 'By Ana Smith', names: ['Jo Black'], image: false }, evidence).names).toEqual([]);
  });
  it('ignores script and image URLs during saved scans and does not invent credits', async () => {
    const row = await savedEvidence('<script>By Sid</script><p>Jo Black writes about writing.</p><img src="https://example.invalid/img.jpg">', null);
    expect(row.excerpts).toEqual([]);
    expect(row.crop).toBeUndefined();
    expect(validateCredit({ image: true, credit: 'Jo Black', names: ['Jo Black'] }, row).names).toEqual([]);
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
    expect(validateCredit({ image: true, credit: 'By Amy Ng', names: ['Amy Ng'] }, { ...evidence, crop }).names).toEqual(['Amy Ng']);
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
