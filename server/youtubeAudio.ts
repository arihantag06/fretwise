/// <reference types="node" />
import { execFile, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { Connect, Plugin } from 'vite';

const ROUTE = '/yt-audio';
const CACHE_DIR = join(tmpdir(), 'fretwise-youtube');
const MAX_SECONDS = 10 * 60;
const VIDEO_ID = /^[\w-]{11}$/;
const CONTENT_TYPES: Record<string, string> = { '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.webm': 'audio/webm', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg' };
const NOT_INSTALLED = 'yt-dlp is not installed. Install it with "brew install yt-dlp", then try again.';

interface Download {
  file: string;
  title: string;
}

class DownloadError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function fromCache(id: string): Download | null {
  const titleFile = join(CACHE_DIR, `${id}.title`);
  if (!existsSync(titleFile)) return null;
  const audio = readdirSync(CACHE_DIR).find((f) => f.startsWith(`${id}.`) && extname(f) in CONTENT_TYPES);
  return audio ? { file: join(CACHE_DIR, audio), title: readFileSync(titleFile, 'utf8') } : null;
}

/** Newer yt-dlp needs a JavaScript runtime for YouTube; the one running this server will do. */
let jsRuntimeArgs: string[] | null = null;
const jsRuntime = () => new Promise<string[]>((resolve) => {
  if (jsRuntimeArgs) return resolve(jsRuntimeArgs);
  execFile('yt-dlp', ['--help'], (error, stdout) => {
    const args = stdout?.includes('--js-runtimes') ? ['--js-runtimes', `node:${process.execPath}`] : [];
    if (!error) jsRuntimeArgs = args;
    resolve(args);
  });
});

async function download(id: string): Promise<Download> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const args = [
    ...(await jsRuntime()),
    '--no-playlist', '--no-simulate', '--no-progress',
    // m4a decodes in every browser, Safari included; no ffmpeg needed since nothing is converted.
    '-f', 'bestaudio[ext=m4a]/bestaudio/best',
    '--match-filters', `duration <= ${MAX_SECONDS}`,
    '--print', 'title', '--print', 'after_move:filepath',
    '-o', join(CACHE_DIR, '%(id)s.%(ext)s'),
    '--', id,
  ];
  return new Promise((resolve, reject) => {
    const proc = spawn('yt-dlp', args);
    let out = '';
    let err = '';
    proc.stdout.on('data', (d: Buffer) => { out += d; });
    proc.stderr.on('data', (d: Buffer) => { err += d; });
    proc.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'ENOENT' ? new DownloadError(501, NOT_INSTALLED) : e));
    proc.on('close', (code) => {
      const [title, file] = out.trim().split('\n');
      if (code === 0 && file && existsSync(file)) {
        writeFileSync(join(CACHE_DIR, `${id}.title`), title);
        return resolve({ file, title });
      }
      if (code === 0) return reject(new DownloadError(413, `Please pick a video shorter than ${MAX_SECONDS / 60} minutes.`));
      const reason = err.split('\n').reverse().find((l) => l.startsWith('ERROR:'));
      reject(new DownloadError(502, reason?.replace(/^ERROR:\s*(\[[^\]]+\]\s*[\w-]+:\s*)?/, '') || 'YouTube refused the download.'));
    });
  });
}

const inFlight = new Map<string, Promise<Download>>();

const handler: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url ?? '', 'http://localhost');
  if (url.pathname !== ROUTE) return next();
  const id = url.searchParams.get('id') ?? '';
  const fail = (status: number, message: string) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(message);
  };
  if (!VIDEO_ID.test(id)) return fail(400, 'That is not a YouTube video ID.');

  const cached = fromCache(id);
  let job = cached ? Promise.resolve(cached) : inFlight.get(id);
  if (!job) {
    job = download(id).finally(() => inFlight.delete(id));
    inFlight.set(id, job);
  }
  job.then(
    ({ file, title }) => {
      res.setHeader('Content-Type', CONTENT_TYPES[extname(file)] ?? 'application/octet-stream');
      res.setHeader('Content-Length', statSync(file).size);
      res.setHeader('X-Title', encodeURIComponent(title));
      createReadStream(file).pipe(res);
    },
    (e: unknown) => fail(e instanceof DownloadError ? e.status : 500, e instanceof Error ? e.message : 'Download failed.'),
  );
};

/** Serves a YouTube video's audio track (via yt-dlp, cached on disk) so it can be processed like an uploaded file. */
export const youtubeAudio = (): Plugin => ({
  name: 'fretwise-youtube-audio',
  configureServer: (server) => { server.middlewares.use(handler); },
  configurePreviewServer: (server) => { server.middlewares.use(handler); },
});
