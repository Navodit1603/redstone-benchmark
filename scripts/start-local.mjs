import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';
import { resolveDocker } from './dev-up-deps.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export function remoteSettings(env = process.env) {
  const url = new URL(env.LLM_BASE_URL ?? 'http://127.0.0.1:18000/v1');
  if (env.LLM_INFERENCE_MODE !== 'ssh-tunnel' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '18000' || url.pathname.replace(/\/$/, '') !== '/v1') {
    throw new Error('Set LLM_INFERENCE_MODE=ssh-tunnel and LLM_BASE_URL=http://127.0.0.1:18000/v1 in .env.');
  }
  if (!/^google\/gemma-4-/.test(env.LLM_MODEL ?? '')) throw new Error('Set LLM_MODEL to the remote Gemma4 model ID in .env.');
  const integer = (name, fallback, min, max) => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}.`);
    return value;
  };
  return { url: url.href.replace(/\/$/, ''), model: env.LLM_MODEL, apiKey: env.LLM_API_KEY ?? '',
    host: env.GPU_SSH_HOST ?? '', user: env.GPU_SSH_USER ?? '',
    identity: env.GPU_SSH_KEY?.replace(/^~\//, `${homedir()}/`),
    sshPort: integer('GPU_SSH_PORT', 22, 1, 65535), remotePort: integer('GPU_REMOTE_PORT', 8000, 1, 65535),
    timeout: integer('GPU_START_TIMEOUT_SECONDS', 600, 10, 3600) };
}

async function modelReady(settings) {
  try {
    const response = await fetch(`${settings.url}/models`, { signal: AbortSignal.timeout(5000),
      headers: settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {} });
    if (!response.ok) return false;
    const data = await response.json();
    return data.data?.some(model => model.id === settings.model) === true;
  } catch { return false; }
}

async function portOccupied() {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: 18000 });
    const finish = occupied => { socket.destroy(); resolve(occupied); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(true));
  });
}

async function main() {
  const flags = process.argv.slice(2);
  if (flags.includes('--help')) {
    console.log('Usage: ./scripts/start-local.sh [--check | --connect-only]\nDefault: open/reuse the SSH tunnel, wait for the GPU model, then run pnpm dev.\nStart start-gpu.sh separately on the GPU host. This launcher never runs remote commands.\n--check: verify the existing model endpoint only.\n--connect-only: open/reuse the tunnel and keep it open, without pnpm dev.');
    return;
  }
  if (flags.some(flag => !['--check', '--connect-only'].includes(flag)) || flags.length > 1) throw new Error('Unknown or conflicting options; use --help.');
  const settings = remoteSettings();
  console.log('Remote GPU configuration: passed');
  if (flags.includes('--check')) {
    if (!await modelReady(settings)) throw new Error('Remote Gemma4 connection: failed; check the GPU server and SSH tunnel.');
    console.log('Remote Gemma4 model endpoint: passed');
    return;
  }
  let socketDir;
  let sshArgs;
  let child;
  let childDetached = false;
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    if (child?.pid) {
      try {
        if (childDetached) process.kill(-child.pid, 'SIGINT');
        else child.kill('SIGINT');
      } catch { /* Already exited. */ }
    }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const run = (command, args) => new Promise((resolve, reject) => {
    if (interrupted) { reject(new Error('Launcher stopped')); return; }
    // SSH authentication needs the caller's controlling terminal for passwords.
    // Give pnpm its own process group so Ctrl+C reaches its whole service tree.
    childDetached = command === 'pnpm';
    child = spawn(command, args, { cwd: repoRoot, detached: childDetached, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => { child = undefined; code === 0 ? resolve() : reject(new Error(`${command} exited ${signal ?? code}`)); });
  });
  try {
    if (!flags.includes('--connect-only')) {
      if (spawnSync('pnpm', ['--version'], { stdio: 'ignore' }).status !== 0) throw new Error('Install the project dependencies with pnpm install first.');
      const dockerReady = () => spawnSync(resolveDocker(), ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore', timeout: 5000 }).status === 0;
      if (!dockerReady() && process.platform === 'darwin') {
        console.log('Docker Desktop: starting');
        await run('open', ['-g', '-a', 'Docker']);
        const deadline = Date.now() + 120000;
        while (!dockerReady() && Date.now() < deadline && !interrupted) await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (interrupted) return;
      if (!dockerReady()) throw new Error('Docker daemon is unavailable. Start Docker and rerun this launcher.');
    }
    if (!await modelReady(settings) && !await portOccupied()) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(settings.host) || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(settings.user)) {
        throw new Error('Fill GPU_SSH_HOST and GPU_SSH_USER in .env. SSH passwords are entered interactively.');
      }
      socketDir = await mkdtemp(join(tmpdir(), 'yfm-'));
      sshArgs = ['-S', join(socketDir, 'ssh'), '-p', String(settings.sshPort)];
      if (settings.identity) sshArgs.push('-i', settings.identity);
      const destination = `${settings.user}@${settings.host}`;
      console.log('SSH connection: authenticating (enter your SSH password if requested)');
      await run('ssh', [...sshArgs, '-M', '-N', '-f', '-o', 'ControlPersist=no', '-o', 'ExitOnForwardFailure=yes',
        '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
        '-L', `127.0.0.1:18000:127.0.0.1:${settings.remotePort}`, destination]);
      console.log('SSH connection: passed');
    }
    const deadline = Date.now() + settings.timeout * 1000;
    while (!await modelReady(settings)) {
      if (interrupted) return;
      if (Date.now() >= deadline) throw new Error('GPU model did not become ready. Run start-gpu.sh on the GPU host and check the tunnel.');
      console.log('Remote Gemma4: waiting; run start-gpu.sh in your GPU terminal');
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    console.log('Remote Gemma4 model endpoint: passed');
    console.log('Local startup only. The GPU model is controlled separately by start-gpu.sh.');
    if (flags.includes('--connect-only')) {
      console.log('Connection ready. Press Ctrl+C to close this launcher’s tunnel.');
      while (!interrupted) await new Promise(resolve => setTimeout(resolve, 500));
    } else {
      await run('pnpm', ['dev']);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    if (socketDir) {
      spawnSync('ssh', [...sshArgs, '-O', 'exit', `${settings.user}@${settings.host}`], { stdio: 'ignore', timeout: 5000 });
      await rm(socketDir, { recursive: true, force: true });
    }
    if (interrupted) process.exitCode = 130;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = process.exitCode || 1; });
}
