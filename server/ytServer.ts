/// <reference types="node" />
/**
 * YouTube download server for deployed copies of the app (e.g. on Vercel), which can't run yt-dlp
 * themselves: YouTube blocks data-centre IPs, but not a computer on a home connection.
 *
 *   npm run yt-server
 *
 * If cloudflared is installed, a free Cloudflare quick tunnel is opened and its public address is
 * printed; paste it into Karaoke → YouTube link → Home download server.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { handleYouTubeAudio } from './youtubeAudio.ts';

const PORT = Number(process.env.PORT) || 8787;

const server = createServer((req, res) => {
  if (handleYouTubeAudio(req, res)) return;
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('Fretwise download server. The app requests /yt-audio?id=<video id>.');
});

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Try: PORT=8788 npm run yt-server` : e.message);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`Fretwise download server running on http://localhost:${PORT}`);
  if (process.argv.includes('--no-tunnel')) return;

  const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`]);
  let announced = false;
  // cloudflared logs to stderr; the public address appears a few seconds after start.
  tunnel.stderr.on('data', (chunk: Buffer) => {
    const address = !announced && /https:\/\/[\w-]+\.trycloudflare\.com/.exec(String(chunk))?.[0];
    if (!address) return;
    announced = true;
    console.log(`\nPublic address (paste into Karaoke → YouTube link → Home download server):\n\n  ${address}\n`);
    console.log('The address changes each time this server restarts. Keep this window open while you use the app.');
  });
  tunnel.on('error', () => {
    console.log([
      '',
      'To reach this server from your deployed app, install cloudflared and run this again:',
      '  macOS:   brew install cloudflared',
      '  Windows: winget install --id Cloudflare.cloudflared',
      '  Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    ].join('\n'));
  });
  tunnel.on('exit', (code) => {
    if (code !== null) console.log(`cloudflared stopped (exit code ${code}). The app can no longer reach this server.`);
  });
  process.once('exit', () => tunnel.kill());
});

// Exiting through process.exit lets helpers (the tunnel, the WARP proxy) stop on 'exit'.
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
