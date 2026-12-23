import { matches, matchResume } from './article-recovery';
import { siteKeys, savedMetadata } from './article-metadata';

describe('article position recovery', () => {
  it('recognizes exact, duplicated and missing passages in code points', () => {
    expect(matches('🌱 café 🌱 café', 'café')).toEqual([2, 9]);
    expect(matches('🌱 café 🌱 café', '🌱')).toEqual([0, 7]);
    expect(matches('aaaa', 'aa')).toEqual([0, 1, 2]);
    expect(matches('quote', 'missing')).toEqual([]);
    expect(matches('quote', ' ')).toEqual([]);
    expect(matches('a'.repeat(10000), 'a')).toHaveLength(100);
  });
  it('recovers a moved resume point only from one matching context', () => {
    const old = 'A passage with an emoji 🌱 and more words.';
    expect(matchResume(old, '🌍 ' + old, 10)).toBe(12);
    expect(matchResume(old, old + old, 10)).toBeNull();
    expect(matchResume(old, 'No related passage.', 10)).toBeNull();
    for (const at of [-1, 1.5, null, 200]) expect(matchResume(old, old, at)).toBeNull();
  });
});
describe('saved metadata', () => {
  it('scopes publisher mappings to the first path component and rejects unsafe sources', () => {
    expect(siteKeys('https://www.Example.org/press/a?q=123')).toEqual(['example.org/press/', 'example.org']);
    expect(siteKeys('https://example.org/other/b')).toEqual(['example.org/other/', 'example.org']);
    for (const value of [null, 'javascript:alert(1)', 'https://secret@host/path']) expect(siteKeys(value)).toEqual([]);
  });
  it('extracts safe publication text and ignores invalid dates', () => {
    const data = savedMetadata({
      source: { authors: [], url: null, publishedAt: '2025-02-30', site: 'example.org', language: 'fr' },
      savedHtml: '<meta property="og:site_name" content="A &amp; B"><nav><p>Ignore</p></nav><p>Read <b>this</b> article.<script>no</script></p>',
    });
    expect(data).toEqual({ language: 'fr', description: 'Read this article.', publication: 'A & B', publishedDate: undefined });
  });
});
