/// <reference types="node" />
import { execFile, spawn } from 'node:child_process';
import {
  chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import type { Plugin } from 'vite';
import { startWarp } from './warp.ts';

const ROUTE = '/yt-audio';
/** Answers without downloading anything, so the app can check that a home server is reachable. */
const PING = `${ROUTE}/ping`;
const CACHE_DIR = join(tmpdir(), 'fretwise-youtube');
const MAX_SECONDS = 10 * 60;
const VIDEO_ID = /^[\w-]{11}$/;
const CONTENT_TYPES: Record<string, string> = { '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.webm': 'audio/webm', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg' };
interface Download {
  file: string;
  title: string;
}

// No parameter properties: `node server/ytServer.ts` runs this file with type stripping only.
class DownloadError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function fromCache(id: string): Download | null {
  const titleFile = join(CACHE_DIR, `${id}.title`);
  if (!existsSync(titleFile)) return null;
  const audio = readdirSync(CACHE_DIR).find((f) => f.startsWith(`${id}.`) && extname(f) in CONTENT_TYPES);
  return audio ? { file: join(CACHE_DIR, audio), title: readFileSync(titleFile, 'utf8') } : null;
}

const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
/** Self-contained builds that need no Python, so a fresh clone works without installing anything. */
const STANDALONE: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'yt-dlp_macos',
  linux: process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux',
  win32: process.arch === 'arm64' ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe',
};
const BUNDLED = join(CACHE_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
/** YouTube changes often and old yt-dlp versions stop working, so the downloaded copy updates itself weekly. */
const UPDATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const run = (bin: string, args: string[]) => new Promise<string | null>((resolve) => {
  execFile(bin, args, { maxBuffer: 1 << 22 }, (error, stdout) => resolve(error ? null : stdout));
});

async function fetchStandalone() {
  const asset = STANDALONE[process.platform];
  if (!asset) throw new DownloadError(501, 'Install yt-dlp (github.com/yt-dlp/yt-dlp) to load YouTube songs on this system.');
  const res = await fetch(RELEASES + asset).catch(() => null);
  if (!res?.ok) throw new DownloadError(502, 'yt-dlp could not be downloaded from GitHub. Check your internet connection and try again.');
  const part = `${BUNDLED}.part`;
  writeFileSync(part, Buffer.from(await res.arrayBuffer()));
  chmodSync(part, 0o755);
  renameSync(part, BUNDLED);
}

interface YtDlp {
  bin: string;
  /** Newer yt-dlp needs a JavaScript runtime for YouTube; the Node running this server will do. */
  extraArgs: string[];
}

async function standalone(): Promise<string | null> {
  try {
    if (!existsSync(BUNDLED)) await fetchStandalone();
    else if (Date.now() - statSync(BUNDLED).mtimeMs > UPDATE_AFTER_MS) {
      await run(BUNDLED, ['-U']);
      utimesSync(BUNDLED, new Date(), new Date());
    }
    return BUNDLED;
  } catch {
    return null;
  }
}

/**
 * YouTube often answers servers in data centres (Render, Oracle…) with "Sign in to confirm you're not
 * a bot". Cookies from a signed-in browser get past it: YTDLP_COOKIES holds a cookies.txt export
 * (Netscape format). Use a spare account, since YouTube may lock accounts it sees doing this.
 */
function cookieArgs(): string[] {
  const cookies = process.env.YTDLP_COOKIES?.trim();
  if (!cookies) return [];
  const file = join(CACHE_DIR, 'cookies.txt');
  writeFileSync(file, `${cookies}\n`, { mode: 0o600 });
  return ['--cookies', file];
}

/** With USE_WARP=1, downloads go through Cloudflare WARP (see warp.ts). */
async function proxyArgs(): Promise<string[]> {
  if (process.env.USE_WARP !== '1') return [];
  try {
    return ['--proxy', await startWarp(CACHE_DIR, () => { ytDlp = null; })];
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error(`Cloudflare WARP could not start: ${reason}`);
    throw new DownloadError(502, `Cloudflare WARP could not start (${reason}). Remove USE_WARP to download without it.`);
  }
}

/**
 * Prefers the official standalone build, downloaded once: it ships the scripts that solve
 * YouTube's signature challenges, which package-manager installs often lack. A yt-dlp on the
 * PATH is the fallback.
 */
async function findYtDlp(): Promise<YtDlp> {
  mkdirSync(CACHE_DIR, { recursive: true });
  for (const bin of [await standalone(), 'yt-dlp']) {
    const help = bin && (await run(bin, ['--help']));
    if (!help) continue;
    const extraArgs = help.includes('--js-runtimes') ? ['--js-runtimes', `node:${process.execPath}`] : [];
    return { bin: bin!, extraArgs: [...extraArgs, ...cookieArgs(), ...(await proxyArgs())] };
  }
  throw new DownloadError(501, 'yt-dlp could not be downloaded from GitHub. Check your internet connection, or install yt-dlp yourself (github.com/yt-dlp/yt-dlp).');
}

let ytDlp: Promise<YtDlp> | null = null;
const getYtDlp = () => (ytDlp ??= findYtDlp().catch((e: unknown) => {
  ytDlp = null;
  throw e;
}));

async function download(id: string): Promise<Download> {
  const { bin, extraArgs } = await getYtDlp();
  const args = [
    ...extraArgs,
    '--no-playlist', '--no-simulate', '--no-progress',
    // m4a decodes in every browser, Safari included; no ffmpeg needed since nothing is converted.
    '-f', 'bestaudio[ext=m4a]/bestaudio/best',
    '--match-filters', `duration <= ${MAX_SECONDS}`,
    '--print', 'title', '--print', 'after_move:filepath',
    '-o', join(CACHE_DIR, '%(id)s.%(ext)s'),
    '--', id,
  ];
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args);
    let out = '';
    let err = '';
    proc.stdout.on('data', (d: Buffer) => { out += d; });
    proc.stderr.on('data', (d: Buffer) => { err += d; });
    proc.on('error', (e: NodeJS.ErrnoException) => {
      ytDlp = null;
      reject(e.code === 'ENOENT' ? new DownloadError(501, 'yt-dlp went missing. Try again to download it.') : e);
    });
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

/** Handles the audio routes and returns true, or returns false for any other URL. */
export function handleYouTubeAudio(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? '', 'http://localhost');
  if (url.pathname !== ROUTE && url.pathname !== PING) return false;
  // A deployed copy of the app (e.g. on Vercel) fetches from a home server on another origin.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'X-Title, Content-Length');
  const fail = (status: number, message: string) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(message);
  };
  if (url.pathname === PING) {
    fail(200, 'fretwise');
    return true;
  }
  const id = url.searchParams.get('id') ?? '';
  if (!VIDEO_ID.test(id)) {
    fail(400, 'That is not a YouTube video ID.');
    return true;
  }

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
  return true;
}

const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  if (!handleYouTubeAudio(req, res)) next();
};

/** Serves a YouTube video's audio track (via yt-dlp, cached on disk) so it can be processed like an uploaded file. */
export const youtubeAudio = (): Plugin => ({
  name: 'fretwise-youtube-audio',
  configureServer: (server) => { server.middlewares.use(middleware); },
  configurePreviewServer: (server) => { server.middlewares.use(middleware); },
});
