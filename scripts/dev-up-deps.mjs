import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const composeFile = join(repoRoot, 'docker/docker-compose.yml');
const containers = [
  ['Minecraft container health', 'yfm-minecraft'],
  ['MemPalace container health', 'yfm-mempalace'],
];

export function resolveDocker() {
  return [join(homedir(), '.docker/bin/docker'), '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker', '/Applications/Docker.app/Contents/Resources/bin/docker']
    .find(existsSync) ?? 'docker';
}

/** A stopped container with stale health data must never pass. */
export function checkContainerHealth(docker, container, execute = execFileSync) {
  const state = JSON.parse(execute(docker, ['inspect', '--format', '{{json .State}}', container],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 }));
  if (state.Running !== true) throw new Error(`${container} is not running (${state.Status ?? 'unknown'})`);
  if (state.Health?.Status !== 'healthy') throw new Error(`${container} health is ${state.Health?.Status ?? 'missing'}`);
}

async function main() {
  const docker = resolveDocker();
  // Docker Desktop's credential helper may be absent from the IDE terminal PATH.
  const env = { ...process.env, PATH: [dirname(docker), '/Applications/Docker.app/Contents/Resources/bin', process.env.PATH ?? ''].join(delimiter) };
  const run = (args, timeout = 10000) => {
    const result = spawnSync(docker, args, { env, encoding: 'utf8', timeout });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(result.stderr.trim() || `Docker exited with code ${result.status}`);
    return result.stdout;
  };
  const check = async (name, operation) => {
    try { await operation(); console.log(`${name}: passed`); return true; }
    catch (error) {
      console.error(`${name}: failed`);
      console.error(`  ${String(error instanceof Error ? error.message : error).replace(/\s+/g, ' ').slice(0, 400)}`);
      return false;
    }
  };
  if (!await check('Docker daemon', () => run(['info', '--format', '{{.ServerVersion}}']))) throw new Error('Docker is unavailable. Start Docker Desktop.');
  if (!process.argv.includes('--check-only')) {
    const started = await check('Docker dependencies', async () => {
      const supportsWait = run(['compose', 'up', '--help']).includes('--wait-timeout');
      const args = ['compose', '-f', composeFile, 'up', '-d', 'minecraft-server', 'mempalace'];
      if (supportsWait) args.push('--wait', '--wait-timeout', '240');
      run(args, 250000);
      if (!supportsWait) {
        const deadline = Date.now() + 240000;
        while (Date.now() < deadline) {
          if (containers.every(([, name]) => {
            try { checkContainerHealth(docker, name); return true; } catch { return false; }
          })) return;
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw new Error('Timed out waiting for healthy Docker dependencies');
      }
    });
    // Print individual health results even when Compose startup fails.
    if (!started) process.exitCode = 1;
  }
  const results = [];
  for (const [label, container] of containers) results.push(await check(label, () => checkContainerHealth(docker, container)));
  if (results.some(passed => !passed) || process.exitCode) throw new Error('Docker startup checks failed.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
