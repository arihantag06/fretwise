import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { youtubeAudio } from './server/youtubeAudio.ts';

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

const site = (prefix: string, target: string, path = ''): ProxyOptions => ({
  target,
  changeOrigin: true,
  headers: BROWSER_HEADERS,
  rewrite: (p) => p.replace(prefix, path),
});

/**
 * Chord sites block cross-origin requests, so chord sheets are fetched through the dev/preview
 * server. vercel.json has the same routes as rewrites for the deployed site; keep them in step.
 */
const chordSites: Record<string, ProxyOptions> = {
  '/ug/search': site('/ug/search', 'https://www.ultimate-guitar.com', '/search.php'),
  '/ug/tab/': site('/ug', 'https://tabs.ultimate-guitar.com'),
  '/gte/': site('/gte', 'https://www.guitaretab.com'),
  '/gtcc/': site('/gtcc', 'https://www.guitartabs.cc'),
};

export default defineConfig({
  plugins: [react(), youtubeAudio()],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  server: { proxy: chordSites },
  preview: { proxy: chordSites },
});
