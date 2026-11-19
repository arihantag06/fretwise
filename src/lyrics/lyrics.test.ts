import { describe, expect, it } from 'vitest';
import { attachToWords, isSynced, parseLyrics, placeChords, shiftLyrics, toLrc } from './lyrics';

describe('parseLyrics', () => {
  it('reads plain text as unsynced lines', () => {
    const lines = parseLyrics('first line here\n\n  second line here  \n');
    expect(lines).toEqual([{ time: null, text: 'first line here' }, { time: null, text: 'second line here' }]);
    expect(isSynced(lines)).toBe(false);
  });

  it('reads LRC timestamps, skips metadata and sorts lines', () => {
    const lines = parseLyrics('[ar:Someone]\n[00:12.50]line two\n[00:03.00]line one\n[01:02.25][01:30.00]chorus line');
    expect(lines).toEqual([
      { time: 3, text: 'line one' },
      { time: 12.5, text: 'line two' },
      { time: 62.25, text: 'chorus line' },
      { time: 90, text: 'chorus line' },
    ]);
    expect(isSynced(lines)).toBe(true);
  });

  it('round-trips through toLrc and shifts timings', () => {
    const lines = parseLyrics('[00:05.00]alpha\n[01:10.40]beta');
    expect(parseLyrics(toLrc(lines))).toEqual(lines);
    expect(shiftLyrics(lines, -0.5).map((l) => l.time)).toEqual([4.5, 69.9]);
  });
});

describe('placeChords', () => {
  const lines = parseLyrics('[00:04.00]alpha beta gamma delta\n[00:08.00]epsilon zeta');
  const segments = [
    { start: 0, end: 4, chord: 'intro' },
    { start: 4, end: 6, chord: 'a' },
    { start: 6, end: 9, chord: 'b' },
    { start: 9, end: 12, chord: 'c' },
  ];

  it('puts each chord change on the line it falls within', () => {
    const { intro, lines: placed } = placeChords(lines, segments, 12);
    expect(intro.map((c) => c.chord)).toEqual(['intro']);
    expect(placed[0].chords.map((c) => [c.chord, c.at])).toEqual([['a', 0], ['b', 0.5]]);
    expect(placed[1].chords.map((c) => [c.chord, c.at])).toEqual([['b', 0], ['c', 0.25]]);
  });

  it('hangs chords on the nearest word', () => {
    const { lines: placed } = placeChords(lines, segments, 12);
    const words = attachToWords(placed[0].text, placed[0].chords);
    expect(words.map((w) => [w.text, w.chords.map((c) => c.chord)])).toEqual([
      ['alpha', ['a']], ['beta', []], ['gamma', ['b']], ['delta', []],
    ]);
  });
});
