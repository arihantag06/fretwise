import { describe, expect, it } from 'vitest';
import { isSynced, parseLyrics, shiftLyrics, toLrc } from './lyrics';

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
