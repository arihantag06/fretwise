import { describe, expect, it } from 'vitest';
import { extension, parseResult } from './onlineSeparator';

describe('parseResult', () => {
  it('returns the files of the completed call', () => {
    const files = [
      { url: 'https://x/file=a_Vocals.flac', orig_name: 'song_(Vocals).flac' },
      { url: 'https://x/file=a_Instrumental.flac', orig_name: 'song_(Instrumental).flac' },
    ];
    const stream = `event: heartbeat\ndata: null\n\nevent: complete\ndata: ${JSON.stringify(files)}\n\n`;
    expect(parseResult(stream)).toEqual(files);
  });

  it('explains when the free GPU quota is used up', () => {
    const stream = 'event: error\ndata: "You have exceeded your GPU quota (60s requested vs. 12s left)."\n\n';
    expect(() => parseResult(stream)).toThrow(/usage limit/);
  });

  it('passes on other server errors', () => {
    expect(() => parseResult('event: error\ndata: "Bad file"\n\n')).toThrow('The online vocal remover failed: Bad file');
  });

  it('treats an empty or unexpected stream as unavailable', () => {
    expect(() => parseResult('event: error\ndata: null\n\n')).toThrow(/unavailable/);
    expect(() => parseResult('')).toThrow(/unavailable/);
    expect(() => parseResult('event: complete\ndata: [null]\n\n')).toThrow(/unavailable/);
  });
});

describe('extension', () => {
  it('maps audio MIME types to file extensions the server accepts', () => {
    expect(extension('audio/mpeg')).toBe('mp3');
    expect(extension('audio/x-m4a')).toBe('m4a');
    expect(extension('audio/mp4')).toBe('m4a');
    expect(extension('audio/webm;codecs=opus')).toBe('webm');
    expect(extension('audio/wav')).toBe('wav');
    expect(extension('')).toBe('mp3');
  });
});
