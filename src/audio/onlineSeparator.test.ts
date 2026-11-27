import { describe, expect, it } from 'vitest';
import { type OnlineProgress, QuotaError, extension, interpret } from './onlineSeparator';

const run = (message: Parameters<typeof interpret>[0]) => {
  const progress: OnlineProgress[] = [];
  const files = interpret(message, (p) => progress.push(p));
  return { files, progress };
};

describe('interpret', () => {
  it('reports the place in line and the start of processing', () => {
    expect(run({ msg: 'estimation', rank: 3 }).progress).toEqual([{ stage: 'queued', position: 3 }]);
    expect(run({ msg: 'estimation', rank: 0 }).progress).toEqual([]);
    expect(run({ msg: 'process_starts' }).progress).toEqual([{ stage: 'separating' }]);
    expect(run({ msg: 'heartbeat' })).toEqual({ files: null, progress: [] });
  });

  it('returns the files of a finished job', () => {
    const data = [
      { url: 'https://x/file=a_Vocals.flac', orig_name: 'song_(Vocals).flac' },
      { url: 'https://x/file=a_Instrumental.flac', orig_name: 'song_(Instrumental).flac' },
    ];
    expect(run({ msg: 'process_completed', success: true, output: { data } }).files).toEqual(data);
  });

  it('recognises the free GPU quota running out', () => {
    const message = {
      msg: 'process_completed',
      success: false,
      output: { error: 'You have exceeded your ZeroGPU runs limit. Authenticate with a Hugging Face token for more quota', title: 'ZeroGPU quota exceeded' },
    };
    expect(() => run(message)).toThrow(QuotaError);
  });

  it('passes on other server errors', () => {
    expect(() => run({ msg: 'process_completed', success: false, output: { error: 'Bad file.' } }))
      .toThrow('The online vocal remover failed (Bad file).');
    expect(() => run({ msg: 'process_completed', success: false, output: { error: null } })).toThrow(/unavailable/);
    expect(() => run({ msg: 'process_completed', success: true, output: { data: [null] } })).toThrow(/unavailable/);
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
