# Yearn for Mines

A Minecraft agent harness using Mineflayer, MCP tools, persistent experience memory,
and remote Gemma4 inference. Current development is on `redstone-benchmark`.

The redstone environment runs **Paper 26.1.2 build 74** in Docker with Java 25,
using a separate superflat, peaceful, creative world. The existing survival save
is preserved. See [REDSTONE_ENVIRONMENT.md](REDSTONE_ENVIRONMENT.md) for server
settings, tool contracts and live-test details.

## Setup

Requires Node 22+, pnpm 12.9.1, Docker Desktop and either a remote GPU
endpoint or an Ollama endpoint signed in for `gemma4:31b-cloud`.
See [Remote GPU setup](REMOTE_GPU.md) for the SSH tunnel and vLLM configuration.
A Minecraft Java 26.1.2 client is optional for viewing or joining the world.

Run **`start-gpu.sh` on the GPU host**, then **`./scripts/start-local.sh`**
(or `pnpm dev:local`) on the laptop. The GPU script controls Gemma; the laptop
script controls the SSH tunnel, Minecraft and dashboard. Each can be stopped
or restarted independently. Laptop SSH settings are in the ignored `.env`.
See [launcher instructions](REMOTE_GPU.md).

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Installation creates `.env` from [.env.example](.env.example) if it is missing.
Start Docker Desktop and your configured LLM endpoint/tunnel before `pnpm dev`.
The development command starts Minecraft and MemPalace in Docker, then the MCP
server and web dashboard.
Startup checks briefly connect a bot to verify Minecraft, then disconnect the
bot they created before the dashboard opens. Start a goal to connect the agent.

JavaScript dependencies live in project-local `node_modules`. Host Python
packages are not required. Any host Python work should use `.venv`; MemPalace
uses its own virtual environment inside Docker.

## Join the world and watch the agent

These steps assume Minecraft and Docker run on the **same computer**.

1. Start Docker Desktop and your LLM endpoint/tunnel, then run `pnpm dev` from this repository.
   Wait for the startup checks to pass. Leave this terminal running.
2. Open the Minecraft Launcher and launch **Minecraft: Java Edition 26.1.2**.
   The server uses Java Edition; a Bedrock client cannot join this setup directly.
3. In Minecraft, select **Multiplayer → Add Server**. Enter:

   | Field | Value |
   | --- | --- |
   | Server Name | `Redstone Agent World` (any name is fine) |
   | Server Address | **`localhost:25565`** |

   The port is **25565**. Put the address and port together in the **Server
   Address** field; there is no separate port field in Java Edition's Add Server
   screen. `127.0.0.1:25565` also works.
4. Click **Done**, select the server, and click **Join Server**. You will enter
   the same persistent superflat, peaceful world as the bot, in creative mode.
   Use your own player account/name, separate from the bot's name.
5. Open the dashboard at **http://localhost:5173**. The bot's default name is
   **`YearnForMines`**. If you changed `MC_USERNAME` in `.env`, use that name
   instead. The temporary startup connection has already been disconnected.
6. Enter a building goal in the dashboard and click **Start**. Starting
   `pnpm dev` alone does not leave a startup bot in the world. Starting a goal
   connects the dashboard's bot; the live tool test uses `RedstoneLLMTest`.
7. Return to Minecraft to watch the bot move, place blocks and remove them in
   the actual world. Find its coordinates in the dashboard's bot status. In
   creative mode, double-tap **Space** to fly and follow it.

If the bot is far away, run this from a second terminal in the repository,
replacing `YourUsername` with your Minecraft player name:

```sh
docker compose -f docker/docker-compose.yml exec minecraft-server rcon-cli "tp YourUsername YearnForMines"
```

This teleports your player to the bot. You do not need to give your player or
the bot operator privileges. For a spectator camera that does not collide with
the build, you can also run:

```sh
docker compose -f docker/docker-compose.yml exec minecraft-server rcon-cli "gamemode spectator YourUsername"
```

Return to creative mode with the same command using `gamemode creative`.
The server also forces creative mode when you rejoin.

| Port | Purpose |
| --- | --- |
| **25565** | Minecraft multiplayer server — use this in the game |
| 5173 | Web dashboard — open this in a browser |
| 3000 | MCP API used by the agent |

If joining fails, confirm the client version is 26.1.2 and the Minecraft
container health check passed. An “outdated client/server” message usually means
the versions differ. An LLM connection or cloud credit error prevents the agent from starting;
the Minecraft server can still be running, but the bot will not play.

The current Docker port mapping binds to `127.0.0.1`, so another computer cannot
join this setup directly. LAN access needs a separate port-binding change;
`localhost` always refers to the computer running your Minecraft client.

## Architecture

| Package | Responsibility |
| --- | --- |
| `packages/shared` | Configuration, schemas, MCP/LLM clients and shutdown helpers |
| `packages/mc-mcp-server` | Mineflayer connection, observations and MCP gameplay tools |
| `packages/agent` | Planning, execution, verification, telemetry and experience memory |
| `packages/web-ui` | React dashboard and Express/WebSocket controller |

The agent and dashboard connect to the Minecraft MCP server over Streamable
HTTP. One controller should own a bot at a time; mutations share an action lock
and cancellation path.

## Tools and knowledge

`MC_TOOL_PROFILE=redstone` is the default runtime profile. Its building tools are
`walk_to`, `look_at`, `get_inventory`, `get_creative_item`, `equip_item`,
`place_block`, `inspect_block` and `remove_block`. Discovery, screenshots, chat
and connection/status tools support the existing harness. Right-click block
configuration is deferred.

The agent loads [knowledge/redstone-basics.md](knowledge/redstone-basics.md)
through `AGENT_KNOWLEDGE_FILE`. It contains component facts and tool mechanics;
models choose layouts and strategies themselves. Memory retains actual action
traces. `save_skill` currently verifies inventory subtasks; circuit-specific
functional scoring remains future work.

The earlier survival tools are retained under `MC_TOOL_PROFILE=survival`.
Their crafting, gathering, smelting and recipe amounts mean total inventory
counts. See [MEMORY.md](MEMORY.md) for memory modes, recall and recovery.

## Validation

Startup automatically prints one result per check:

```text
Docker daemon: passed
Minecraft container health: passed
MemPalace container health: passed
Agent MCP connection: passed
Agent tool access: passed
Minecraft bot connection: passed
Minecraft bot status: passed
Agent knowledge file: passed
MemPalace connection: passed
Remote Gemma4 configuration: passed
Remote Gemma4 connection: passed
```

Failures print `test name: failed` with a short reason. Required failures prevent
the dashboard or CLI agent from starting. Memory failures are optional unless
`AGENT_MEMORY_REQUIRED=true`. The checks verify actual running/healthy Docker
state, MCP tools, bot position and creative mode, knowledge availability, memory
access and a tiny remote completion that verifies inference and any authentication
or credit requirements. They
never load a local model or begin an agent goal.

To repeat checks against already-running containers and an MCP server:

```sh
pnpm startup:check
```

This command disconnects a bot it created for the check and leaves existing bot
connections alone. Docker-only checks are available with
`node scripts/dev-up-deps.mjs --check-only`.

```sh
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

Normal tests do not call an LLM. With Minecraft running:

```sh
pnpm redstone:smoke       # Deterministic live tool check; no LLM
pnpm redstone:test:llm    # Remote Gemma4: five verified building cycles
```

The test uses the configured GPU tunnel or cloud model, refuses laptop inference, and writes
`results/redstone-tools-llm.json`. It compares tool responses with observed
inventory and world state; model claims alone cannot pass. Lifecycle, chat,
discovery and screenshots are outside its eight-building-tool scope.

## Commands and configuration

- `pnpm dev:webstack` and `pnpm dev:all` alias `pnpm dev`.
- `pnpm dev:mcp`, `pnpm dev:web`, `pnpm start:web` run individual development services.
- `pnpm dev:all:agent` starts dependencies plus MCP and the CLI agent.
- `pnpm dev:minecraft` and `pnpm dev:mempalace` run Docker dependencies.
- `pnpm docker:up`, `pnpm docker:logs`, `pnpm docker:down` manage the Docker stack.
- `pnpm docker:reset` deletes Compose volumes; it is not a world-switch command.

Configuration is validated by `loadConfig()` in `packages/shared`. The connection
and model defaults are `MC_VERSION=26.1.2`, `MC_TOOL_PROFILE=redstone` and
`LLM_MODEL=gemma4:31b-cloud`. Ollama can listen on localhost while forwarding
that model's requests to the cloud. Docker clients use `host.docker.internal`
to reach the host endpoint. For GPU inference through SSH, follow
[REMOTE_GPU.md](REMOTE_GPU.md); this uses the agent/dashboard on the host.
All supported settings are listed in [.env.example](.env.example).

Prior survival experiment protocols and implementation reviews are retained in
[BENCHMARKS.md](BENCHMARKS.md), [HARNESS_REVIEW.md](HARNESS_REVIEW.md) and
[PERFORMANCE_REVIEW.md](PERFORMANCE_REVIEW.md).

## License

MIT
