import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, copyFile, symlink, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { remoteSettings } from '../start-local.mjs';

const env = { LLM_INFERENCE_MODE: 'ssh-tunnel', LLM_BASE_URL: 'http://127.0.0.1:18000/v1', LLM_MODEL: 'google/gemma-4-31B-it-qat-w4a16-ct' };

test('laptop settings require an explicit GPU tunnel and validate ports/timeouts', () => {
  assert.equal(remoteSettings(env).remotePort, 8000);
  for (const patch of [
    { LLM_INFERENCE_MODE: 'cloud' }, { LLM_BASE_URL: 'http://localhost:11434/v1' },
    { LLM_MODEL: 'gemma4:12b' }, { GPU_REMOTE_PORT: '0' },
    { GPU_SSH_PORT: '22 -o bad' }, { GPU_START_TIMEOUT_SECONDS: 'NaN' },
  ]) assert.throws(() => remoteSettings({ ...env, ...patch }));
});

test('laptop dotenv values are parsed as data without executing shell syntax', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yfm-env-test-'));
  try {
    const file = join(dir, '.env');
    await writeFile(file, 'YFM_TEST_VALUE=hello $(exit 77) world\n');
    const result = spawnSync(process.execPath, [`--env-file=${file}`, '-e', 'process.stdout.write(process.env.YFM_TEST_VALUE)'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'hello $(exit 77) world');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('standalone GPU script explains its role without requiring the repository or GPU environment', () => {
  const result = spawnSync('bash', [new URL('../start-gpu.sh', import.meta.url).pathname, '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Ctrl\+C stops only this model/);
});

test('GPU script refuses a missing environment without creating one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yfm-gpu-test-'));
  try {
    const file = join(dir, 'start-gpu.sh');
    await copyFile(new URL('../start-gpu.sh', import.meta.url), file);
    const result = spawnSync('bash', [file], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing .venv-managed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const python = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
test('standalone GPU launcher uses its own env, literal secrets and the correct vLLM arguments', { skip: python.status !== 0 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yfm-gpu-test-'));
  try {
    const bin = join(dir, '.venv-managed/bin');
    await mkdir(bin, { recursive: true });
    await symlink(python.stdout.trim(), join(bin, 'python'));
    const file = join(dir, 'start-gpu.sh');
    await copyFile(new URL('../start-gpu.sh', import.meta.url), file);
    const stub = join(bin, 'vllm');
    await writeFile(stub, `#!${python.stdout.trim()}\nimport json, os, sys\nprint(json.dumps({'args':sys.argv[1:], 'key':os.environ.get('VLLM_API_KEY'), 'cache':os.environ['HF_HOME']}))\n`);
    await chmod(stub, 0o700);
    await writeFile(join(dir, 'gemma4-tools.jinja'), 'test fixture');
    await writeFile(join(dir, '.env'), 'LLM_API_KEY="dummy $(exit 77) secret"\nGPU_MEMORY_UTILIZATION=0.35\nGPU_MAX_MODEL_LEN=8192\nGPU_REMOTE_PORT=65123\n');
    const cleanEnv = { ...process.env };
    for (const key of ['LLM_MODEL', 'LLM_API_KEY', 'VLLM_API_KEY', 'GPU_MEMORY_UTILIZATION', 'GPU_MAX_MODEL_LEN', 'GPU_REMOTE_PORT', 'HF_HOME']) delete cleanEnv[key];
    const result = spawnSync('bash', [file], { env: cleanEnv, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert.equal(observed.key, 'dummy $(exit 77) secret');
    assert.equal(observed.cache, join(dir, 'model-cache'));
    assert.deepEqual(observed.args.slice(0, 2), ['serve', env.LLM_MODEL]);
    for (const [option, value] of [['--host', '127.0.0.1'], ['--port', '65123'], ['--gpu-memory-utilization', '0.35'], ['--max-model-len', '8192'], ['--tool-call-parser', 'gemma4']]) {
      assert.equal(observed.args[observed.args.indexOf(option) + 1], value);
    }
    await writeFile(join(dir, '.env'), 'GPU_MEMORY_UTILIZATION=2\n');
    const invalid = spawnSync('bash', [file], { env: cleanEnv, encoding: 'utf8' });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Invalid GPU_REMOTE_PORT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
