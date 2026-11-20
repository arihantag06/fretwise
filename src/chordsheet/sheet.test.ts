import { describe, expect, it } from 'vitest';
import { alignToLyrics, isChordName, lineText, parseChordSheet, transposeChordName } from './sheet';
import { readPageData } from './ultimateGuitar';

const UG = [
  'Capo 2',
  '',
  '[Intro]',
  '[ch]Am[/ch]   [ch]E7[/ch]   [ch]G[/ch]   [ch]D[/ch]   x2',
  '',
  '[Verse]',
  '[tab][ch]Am[/ch]                         [ch]E7[/ch]',
  '  On a dark desert highway, cool wind in my hair[/tab]',
  '[tab]              [ch]D[/ch]',
  'This could be heaven or this could be hell[/tab]',
].join('\r\n');

describe('parseChordSheet', () => {
  it('reads Ultimate Guitar markup into sections, chord rows and chorded lyrics', () => {
    const lines = parseChordSheet(UG);
    expect(lines.map((l) => l.kind)).toEqual(['lyric', 'blank', 'section', 'chords', 'blank', 'section', 'lyric', 'lyric']);
    expect(lines[3]).toEqual({
      kind: 'chords',
      parts: [{ chord: 'Am', text: '' }, { chord: 'E7', text: '' }, { chord: 'G', text: '' }, { chord: 'D', text: '' }, { chord: null, text: 'x2' }],
    });
    expect(lines[6]).toEqual({
      kind: 'lyric',
      chunks: [{ chord: 'Am', text: 'On a dark desert highway, ' }, { chord: 'E7', text: 'cool wind in my hair' }],
    });
  });

  it('keeps words sung before the first chord in their own chunk', () => {
    const line = parseChordSheet(UG)[7];
    expect(line).toEqual({
      kind: 'lyric',
      chunks: [{ chord: null, text: 'This could be ' }, { chord: 'D', text: 'heaven or this could be hell' }],
    });
    expect(lineText(line)).toBe('This could be heaven or this could be hell');
  });

  it('reads plain chords-over-lyrics text copied from a website', () => {
    const lines = parseChordSheet('[Chorus]\nF            C\nWelcome to the Hotel California\nAm I dreaming?');
    expect(lines[1]).toEqual({ kind: 'lyric', chunks: [{ chord: 'F', text: 'Welcome to th' }, { chord: 'C', text: 'e Hotel California' }] });
    expect(lines[2]).toEqual({ kind: 'lyric', chunks: [{ chord: null, text: 'Am I dreaming?' }] });
  });
});

describe('chord names', () => {
  it('recognises chords but not words', () => {
    expect(['Am', 'E7', 'F#m7b5', 'Cadd9', 'D/F#', 'Bbmaj7', 'Gsus4'].every(isChordName)).toBe(true);
    expect(['A', 'Am'].every(isChordName)).toBe(true);
    expect(['Bad', 'Add', 'Dad', 'Hey', 'Em-'].some(isChordName)).toBe(false);
  });

  it('transposes roots and bass notes, keeping flats as flats', () => {
    expect(transposeChordName('Am', 2)).toBe('Bm');
    expect(transposeChordName('E7', 2)).toBe('F#7');
    expect(transposeChordName('D/F#', 2)).toBe('E/G#');
    expect(transposeChordName('Bbmaj7', 2)).toBe('Cmaj7');
    expect(transposeChordName('Eb', -1)).toBe('D');
    expect(transposeChordName('x2', 2)).toBe('x2');
  });
});

describe('alignToLyrics', () => {
  it('matches sheet lines to synced lyrics in order, skipping lines it cannot match', () => {
    const lines = parseChordSheet(UG);
    const times = alignToLyrics(lines, [
      { time: 52.7, text: 'On a dark desert highway, cool wind in my hair' },
      { time: 56.1, text: 'Warm smell of colitas, rising up through the air' },
      { time: 80.4, text: 'This could be Heaven or this could be Hell' },
    ]);
    expect(times[6]).toBe(52.7);
    expect(times[7]).toBe(80.4);
    expect(times[3]).toBeNull();
    expect(times[0]).toBeNull();
  });
});

describe('readPageData', () => {
  it('reads the JSON Ultimate Guitar embeds in its pages', () => {
    const html = '<div class="js-store" data-content="{&quot;store&quot;:{&quot;page&quot;:{&quot;data&quot;:{&quot;tab&quot;:{&quot;song_name&quot;:&quot;Hotel California&quot;,&quot;artist_name&quot;:&quot;Eagles &amp; friends&quot;}}}}}"></div>';
    expect(readPageData(html).tab).toEqual({ song_name: 'Hotel California', artist_name: 'Eagles & friends' });
  });

  it('reports the page as unavailable when it has no data', () => {
    expect(() => readPageData('<!doctype html><div id="root"></div>')).toThrow('dev server');
  });
});
