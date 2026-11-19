import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanTitle, parseSongTitle, searchLyrics, similarity } from './search';

describe('parseSongTitle', () => {
  it('splits YouTube titles and drops video suffixes', () => {
    expect(parseSongTitle('Oasis - Wonderwall (Official Video)')).toEqual({ artist: 'Oasis', title: 'Wonderwall' });
    expect(parseSongTitle('Coldplay – Yellow [HD] | Parlophone')).toEqual({ artist: 'Coldplay', title: 'Yellow' });
    expect(parseSongTitle('Fueled By Ramen: Paramore - Misery Business')).toEqual({ artist: 'Paramore', title: 'Misery Business' });
    expect(parseSongTitle('Adele: Hello')).toEqual({ artist: 'Adele', title: 'Hello' });
  });

  it('keeps the whole title when there is no artist', () => {
    expect(parseSongTitle('"Hotel California" Official Audio')).toEqual({ artist: '', title: 'Hotel California' });
    expect(parseSongTitle('my_recording')).toEqual({ artist: '', title: 'my recording' });
  });

  it('never cleans a title down to nothing', () => {
    expect(cleanTitle('(Official Video)')).toBe('(Official Video)');
  });
});

describe('similarity', () => {
  it('ignores word order, punctuation and extra words', () => {
    expect(similarity('Oasis-Wonderwall', 'wonderwall oasis')).toBe(100);
    expect(similarity('Oasis Wonderwall (Remastered)', 'Oasis Wonderwall')).toBe(100);
  });

  it('ignores features unless asked for', () => {
    expect(similarity('Artist Song (feat. Someone)', 'Artist Song')).toBe(100);
  });

  it('scores unrelated songs low', () => {
    expect(similarity('Doja Cat Casual', 'Oasis Wonderwall')).toBeLessThan(65);
  });
});

describe('searchLyrics', () => {
  afterEach(() => vi.unstubAllGlobals());

  const track = (id: number, extra: object) => ({
    id, trackName: 'Wonderwall', artistName: 'Oasis', albumName: 'Morning Glory', duration: 259,
    instrumental: false, plainLyrics: 'Today is gonna be the day', syncedLyrics: null, ...extra,
  });

  it('prefers synced lyrics of the right length and drops poor matches', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([
      track(1, {}),
      track(2, { syncedLyrics: '[00:10.00] Today is gonna be the day', duration: 400 }),
      track(3, { syncedLyrics: '[00:17.87] Today is gonna be the day' }),
      track(4, { trackName: 'Casual', artistName: 'Doja Cat', syncedLyrics: '[00:01.00] nope' }),
      track(5, { instrumental: true, plainLyrics: null }),
    ])));
    vi.stubGlobal('fetch', fetchMock);

    const results = await searchLyrics('Oasis - Wonderwall (Official Video)', 258);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results.map((r) => r.id)).toEqual([3, 1]);
    expect(results[0]).toMatchObject({ synced: true, lyrics: '[00:17.87] Today is gonna be the day' });
  });

  it('reports a failed search', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    await expect(searchLyrics('Wonderwall')).rejects.toThrow('503');
  });
});
