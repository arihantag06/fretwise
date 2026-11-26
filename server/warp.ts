/// <reference types="node" />
/**
 * Routes yt-dlp through Cloudflare WARP (free, no account) so YouTube sees a Cloudflare address
 * instead of a data-centre one, which it often answers with "Sign in to confirm you're not a bot".
 * Runs without root: wgcf registers a WARP device and writes a WireGuard profile, and wireproxy
 * runs that tunnel in user space as a local SOCKS5 proxy. Needs outbound UDP to Cloudflare.
 */
import { execFile, spawn } from 'node:child_process';
import { chmodSync, existsSync, renameSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

const WGCF = 'https://github.com/ViRb3/wgcf/releases/download/v2.3.1/wgcf_2.3.1_';
const WIREPROXY = 'https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_';
const PORT = Number(process.env.WARP_PORT) || 40000;
const ARCHES: Partial<Record<string, string>> = { x64: 'amd64', arm64: 'arm64' };

const exec = (bin: string, args: string[], cwd: string) => new Promise<void>((resolve, reject) => {
  execFile(bin, args, { cwd }, (error, _stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve()));
});

async function fetchTo(url: string, dest: string) {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error(`could not download ${url}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function install(dir: string, target: string) {
  const wgcf = join(dir, 'wgcf');
  if (!existsSync(wgcf)) {
    await fetchTo(WGCF + target, `${wgcf}.part`);
    chmodSync(`${wgcf}.part`, 0o755);
    renameSync(`${wgcf}.part`, wgcf);
  }
  const wireproxy = join(dir, 'wireproxy');
  if (!existsSync(wireproxy)) {
    await fetchTo(`${WIREPROXY + target}.tar.gz`, join(dir, 'wireproxy.tar.gz'));
    await exec('tar', ['xzf', 'wireproxy.tar.gz', 'wireproxy'], dir);
  }
  return { wgcf, wireproxy };
}

function waitForPort(port: number, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  return new Promise<void>((resolve, reject) => {
    const attempt = () => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(); });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error('wireproxy did not start'));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

/** Starts the WARP proxy and returns its URL for yt-dlp's --proxy. `onExit` runs if it later stops. */
export async function startWarp(dir: string, onExit: () => void): Promise<string> {
  const arch = ARCHES[process.arch];
  if (!arch || (process.platform !== 'linux' && process.platform !== 'darwin')) {
    throw new Error(`not supported on ${process.platform}/${process.arch}`);
  }
  const { wgcf, wireproxy } = await install(dir, `${process.platform}_${arch}`);
  if (!existsSync(join(dir, 'wgcf-account.toml'))) await exec(wgcf, ['register', '--accept-tos'], dir);
  if (!existsSync(join(dir, 'wgcf-profile.conf'))) await exec(wgcf, ['generate'], dir);

  const config = join(dir, 'wireproxy.conf');
  writeFileSync(config, `WGConfig = ${join(dir, 'wgcf-profile.conf')}\n\n[Socks5]\nBindAddress = 127.0.0.1:${PORT}\n`);
  const proc = spawn(wireproxy, ['-c', config], { stdio: 'ignore' });
  process.once('exit', () => proc.kill());
  proc.on('exit', (code) => {
    console.log(`Cloudflare WARP proxy stopped (exit code ${code}).`);
    onExit();
  });
  try {
    await waitForPort(PORT, 10_000);
  } catch (e) {
    proc.kill();
    throw e;
  }
  console.log(`Cloudflare WARP proxy running on 127.0.0.1:${PORT}; YouTube downloads go through it.`);
  return `socks5://127.0.0.1:${PORT}`;
}
