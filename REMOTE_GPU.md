# Independent laptop and GPU launchers

| Script | Run on | Starts | Ctrl+C stops |
| --- | --- | --- | --- |
| `start-gpu.sh` | GPU host | Gemma4 under vLLM | That model process |
| `scripts/start-local.sh` | Laptop | SSH tunnel, Docker dependencies, MCP, dashboard | Local dev services and any tunnel it created |

The SSH tunnel originates on the laptop: `127.0.0.1:18000` forwards to
`127.0.0.1:8000` on the GPU host. A tunnel originating on the GPU would require
an SSH server reachable on the laptop. Your separate GPU login controls only
the model; the laptop script handles forwarding.

## Copy the GPU script once

From the project folder on the laptop, replace the SSH destination with yours:

```sh
scp scripts/start-gpu.sh scripts/gpu.env.example USERNAME@GPU_HOST:~/minecraft-llm/
```

Log into the GPU machine yourself. In that terminal:

```sh
cd ~/minecraft-llm
chmod +x start-gpu.sh
# Optional: create GPU-specific config if one does not exist yet.
test -f .env || cp gpu.env.example .env
./start-gpu.sh
```

Wait for `Application startup complete`. The model runs in the foreground and
logs appear in that terminal. The script needs the existing `.venv-managed`
environment and `gemma4-tools.jinja` beside it, and reuses `model-cache`. No
repository checkout, Node, Docker or Minecraft is needed on the GPU. Python
and packages remain in the existing managed environment.

The GPU's own `.env` may contain:

```dotenv
LLM_MODEL=google/gemma-4-31B-it-qat-w4a16-ct
GPU_REMOTE_PORT=8000
GPU_MEMORY_UTILIZATION=0.4
GPU_MAX_MODEL_LEN=16384
LLM_API_KEY=
```

These are also the defaults when the file is absent. Exported variables take
precedence. Quote values containing spaces; values are parsed as data and never
executed. If using an API key, set the same `LLM_API_KEY` on the laptop. Keep the
two `.env` files separate; do not copy the complete laptop configuration.

The memory fraction must fit the memory currently available on the shared GPU;
it does not isolate other users' jobs. The script refuses an occupied API port
and does not kill an existing server. If the old manually started vLLM is still
running, stop it in its original GPU terminal before switching to this script.
To check an existing server without starting another model:

```sh
./start-gpu.sh --check
```

## Start the laptop

Your ignored project `.env` contains the laptop's connection settings:

```dotenv
GPU_SSH_HOST=your-gpu-host
GPU_SSH_USER=your-username
GPU_SSH_PORT=22
GPU_SSH_KEY=
GPU_REMOTE_PORT=8000
GPU_START_TIMEOUT_SECONDS=600
LLM_INFERENCE_MODE=ssh-tunnel
LLM_BASE_URL=http://127.0.0.1:18000/v1
LLM_MODEL=google/gemma-4-31B-it-qat-w4a16-ct
LLM_ENABLE_THINKING=false
AGENT_MAX_CONTEXT_TOKENS=9000
```

From the project folder:

```sh
./scripts/start-local.sh
# Equivalent: pnpm dev:local
```

SSH asks for a password when opening a new tunnel. Do not store that password
in `.env`. `GPU_SSH_KEY` is an optional key file path, not the key contents.
An existing working tunnel is reused. Docker Desktop opens automatically on
macOS if needed. Once the GPU model is reachable, `pnpm dev` starts Minecraft,
MemPalace, MCP and the dashboard. Startup checks verify actual inference and
Docker/Minecraft connections. Open `http://localhost:5173` to start a goal;
join the world with Minecraft Java Edition at `localhost:25565`.

The laptop waits up to `GPU_START_TIMEOUT_SECONDS` for the separately started
model. It never runs commands on the GPU host or starts/stops its model.
Local inference and automatic fallback to Ollama remain disabled.

```sh
./scripts/start-local.sh --check          # Model-list check only; starts nothing
./scripts/start-local.sh --connect-only   # Tunnel only, without Minecraft/dashboard
```

## Restart either side

- **Laptop:** Ctrl+C in its terminal, then rerun `start-local.sh`. The GPU model
  keeps running. Docker containers and world data remain intact.
- **GPU model:** Ctrl+C in the GPU terminal, then rerun `start-gpu.sh`. The laptop
  services and tunnel stay open. In-flight requests may fail while the model
  reloads; restart an interrupted goal from the dashboard after it is ready.
- A tunnel that existed before the laptop launcher stays open when it exits.
  Close that tunnel in its original terminal when no longer needed.

The model is the quantized `google/gemma-4-31B-it-qat-w4a16-ct` checkpoint,
currently served by vLLM 0.33.0. Record the model ID, context and thinking setting
in experiments. The `.venv-managed` environment includes the Python headers
Triton requires; the original system-Python environment lacked `Python.h`.
