#!/usr/bin/env bash
# Copy this standalone file to ~/minecraft-llm/ on the GPU host.
set -euo pipefail

if [[ "${1:-}" == --help ]]; then
  echo 'Usage: ./start-gpu.sh [--check]'
  echo 'Run in the GPU terminal. Reads .env alongside this script and starts vLLM in the foreground.'
  echo 'Ctrl+C stops only this model. The laptop owns the SSH tunnel and Minecraft services.'
  exit 0
fi
gpu_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -x "$gpu_dir/.venv-managed/bin/python" ]]; then
  echo 'Missing .venv-managed/bin/python. Put this script in ~/minecraft-llm beside the existing virtual environment.' >&2
  exit 1
fi

# Stdlib only: parse configuration as data and exec vLLM in the existing venv.
exec "$gpu_dir/.venv-managed/bin/python" - "$gpu_dir" "$@" <<'PY'
import json
import os
from pathlib import Path
import shlex
import socket
import sys
import urllib.request

root = Path(sys.argv[1])
flags = sys.argv[2:]
if flags not in ([], ['--check']):
    sys.exit('Usage: ./start-gpu.sh [--check]')

keys = {'LLM_MODEL', 'LLM_API_KEY', 'GPU_REMOTE_PORT', 'GPU_MEMORY_UTILIZATION', 'GPU_MAX_MODEL_LEN'}
env_file = root / '.env'
if env_file.is_file():
    for line_number, line in enumerate(env_file.read_text().splitlines(), 1):
        key, separator, value = line.strip().partition('=')
        if key not in keys or not separator:
            continue
        try:
            parts = shlex.split(value, comments=True)
            if len(parts) > 1:
                raise ValueError('quote values containing spaces')
        except ValueError as error:
            sys.exit(f'.env line {line_number}: {error}')
        os.environ.setdefault(key, parts[0] if parts else '')

model = os.environ.get('LLM_MODEL') or 'google/gemma-4-31B-it-qat-w4a16-ct'
if not model.startswith('google/gemma-4-'):
    sys.exit('LLM_MODEL must be a Google Gemma4 checkpoint ID.')
try:
    port = int(os.environ.get('GPU_REMOTE_PORT') or '8000')
    memory = float(os.environ.get('GPU_MEMORY_UTILIZATION') or '0.4')
    context = int(os.environ.get('GPU_MAX_MODEL_LEN') or '16384')
    if not 1 <= port <= 65535 or not 0 < memory <= 1 or context < 2048:
        raise ValueError()
except ValueError:
    sys.exit('Invalid GPU_REMOTE_PORT, GPU_MEMORY_UTILIZATION or GPU_MAX_MODEL_LEN in .env.')

api_key = os.environ.get('LLM_API_KEY', '')
if flags == ['--check']:
    request = urllib.request.Request(f'http://127.0.0.1:{port}/v1/models')
    if api_key:
        request.add_header('Authorization', 'Bearer ' + api_key)
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            data = json.load(response)
        if not any(item.get('id') == model for item in data.get('data', [])):
            raise ValueError('configured model not found')
    except Exception:
        sys.exit('GPU model endpoint: failed; start the model or check .env.')
    print('GPU model endpoint: passed')
    sys.exit(0)

with socket.socket() as probe:
    probe.settimeout(1)
    if probe.connect_ex(('127.0.0.1', port)) == 0:
        sys.exit(f'Port {port} is already in use. The existing server was left running. Use --check to verify it.')
executable = root / '.venv-managed/bin/vllm'
if not executable.is_file() or not (root / 'gemma4-tools.jinja').is_file():
    sys.exit('Missing vLLM or gemma4-tools.jinja in the GPU environment; see REMOTE_GPU.md.')
os.chdir(root)
os.environ.setdefault('HF_HOME', str(root / 'model-cache'))
if api_key:
    os.environ['VLLM_API_KEY'] = api_key
print('GPU configuration: passed', flush=True)
print('Starting Gemma4. Ctrl+C stops this model only; laptop services stay running.', flush=True)
os.execv(str(executable), [str(executable), 'serve', model,
    '--host', '127.0.0.1', '--port', str(port),
    '--gpu-memory-utilization', str(memory), '--max-model-len', str(context),
    '--max-num-seqs', '1', '--enable-auto-tool-choice', '--tool-call-parser', 'gemma4',
    '--reasoning-parser', 'gemma4', '--chat-template', str(root / 'gemma4-tools.jinja'),
    '--limit-mm-per-prompt', '{"image":0,"audio":0}'])
PY
