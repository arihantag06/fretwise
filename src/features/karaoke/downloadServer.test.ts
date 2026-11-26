import { describe, expect, it } from 'vitest';
import { normalizeServer } from './downloadServer';

describe('normalizeServer', () => {
  it('keeps just the origin of a pasted address', () => {
    expect(normalizeServer(' https://calm-river-12.trycloudflare.com/ ')).toBe('https://calm-river-12.trycloudflare.com');
    expect(normalizeServer('https://calm-river-12.trycloudflare.com/yt-audio?id=x')).toBe('https://calm-river-12.trycloudflare.com');
  });

  it('adds https when the scheme is missing', () => {
    expect(normalizeServer('calm-river-12.trycloudflare.com')).toBe('https://calm-river-12.trycloudflare.com');
  });

  it('keeps an explicit http address and port', () => {
    expect(normalizeServer('http://192.168.1.20:8787')).toBe('http://192.168.1.20:8787');
  });

  it('rejects blanks and junk', () => {
    expect(normalizeServer('   ')).toBeNull();
    expect(normalizeServer('not a url')).toBeNull();
  });
});
