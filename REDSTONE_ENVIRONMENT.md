# Creative redstone environment

Branch: `redstone-benchmark`. This sets up the environment and primitive tools;
benchmark tasks and circuit scoring are a later step.

## Runtime

- Paper **26.1.2 build 74**, Java 25, Mineflayer **4.39.0**.
  Paper currently offers 26.3, while Mineflayer supports the 26.1 protocol family.
  26.1.2 is the newest mutually supported release checked on November 13, 2026.
  Versions and the Paper build are pinned rather than silently upgraded.
- `itzg/minecraft-server:java25` downloads the pinned Paper release. Its Java
  heap starts at 512 MB and can grow to 2 GB; view/simulation distances are 6/4.
- Separate `redstone-world` Docker volume, world name `redstone`, flat terrain,
  fixed seed, no generated structures, peaceful difficulty, forced creative mode.
  The default superflat layers put the surface near Y=-60; observe the actual
  spawn before using coordinates. Normal block updates and redstone timing remain
  enabled. No circuit-changing Paper optimizations are enabled by this project.
- Existing survival `minecraft-data` volume is retained. Starting this branch's
  server replaces the running `yfm-minecraft` container with one using the new
  volume; it does not migrate or erase the survival save. Do not use
  `docker:reset` to switch worlds: that command deletes Compose volumes.
- Gemma uses an OpenAI-compatible endpoint: Ollama Cloud or vLLM on a remote
  GPU through SSH. See [REMOTE_GPU.md](REMOTE_GPU.md) for the GPU configuration.

## Start

Start Docker Desktop and the configured LLM endpoint/tunnel, then:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Use Node 22+ and the pinned pnpm 12.9.1 (`corepack enable`). JavaScript dependencies
stay under the project's `node_modules`; Python virtual environments cannot
contain Node packages. A local `.venv` is reserved for any host Python work:

```sh
python3 -m venv .venv
source .venv/bin/activate
# For future Python dependencies: python -m pip install <package>
```

No host Python packages are required by the current harness. MemPalace's Python
packages are installed into `/opt/venv` inside its Docker container. The local `.venv` is excluded from Docker build contexts.

`pnpm dev` starts Minecraft and MemPalace, then the MCP server and dashboard.
Startup automatically reports Docker health, agent/MCP tool access, bot connection
and status, knowledge availability, memory access and remote Gemma4 connectivity as
`test name: passed` or `test name: failed`. Required failures stop startup; cloud
credits/authentication errors are included. The inference probe requests at most eight
output tokens and never loads a local model. The bot connects for verification;
dashboard startup then disconnects the bot it created. Set a goal in the dashboard
after checks pass. Use `pnpm startup:check` to repeat checks against an existing
MCP server and containers. To run only Minecraft:

```sh
docker compose -f docker/docker-compose.yml up -d minecraft-server
docker compose -f docker/docker-compose.yml logs -f minecraft-server
```

The Minecraft port is bound to localhost. A Java client on 26.1.2 can connect
to `localhost:25565`. The bot does not require operator privileges. Docker's
RCON supports server administration and is not exposed as an agent tool.
See [Join the world and watch the agent](README.md#join-the-world-and-watch-the-agent)
for the Multiplayer screen fields, dashboard controls and optional spectator setup.

Use `pnpm redstone:smoke` with the server running to check creative inventory,
walking, ordinary blocks, wire, a piston, an observer, inspection and removal
through the actual MCP tool schemas. It uses the dedicated `RedstoneSmoke` account, clears that account's inventory, chooses empty
space near spawn and removes only its own placed blocks at the end. Do not run
it while another process controls the same bot account.

## Agent interface

### Five-cycle LLM tool test

```sh
pnpm redstone:test:llm
```

With Minecraft and the configured remote endpoint running, this live test
asks Gemma4 to execute five full building cycles: stone, redstone wire, repeater,
piston and observer. Each cycle must use all eight building tools: obtain an item,
read inventory, equip it, walk, look, place, inspect the placed block and remove it.
The LLM chooses the actual calls and arguments. The test provides a clear patch,
one target block position and alternating walking waypoints. It does not execute
the required calls on the LLM's behalf.

The verifier compares tool responses with Mineflayer's world/inventory state,
requires actual movement, checks directional properties and confirms that each
placed block is removed. A no-op removal or a model's written success claim
cannot pass. Each tool needs a verified success in every cycle, yielding at least
five verified calls per tool. Retries and errors remain in the report; a tool
claiming success without the corresponding state change makes the run fail.

Results go to `results/redstone-tools-llm.json`, including individual attempts,
arguments, before/after state, failures, per-tool counts and overall pass/fail.
It also records the model ID, endpoint, inference mode and thinking setting.
The command exits nonzero on failure and checkpoints results after each model
turn. The default budget is twelve model turns per cycle and fifteen minutes
overall. Set `REDSTONE_TEST_REPORT` or `REDSTONE_TEST_TIMEOUT_MS` to override the
output path or time limit. This calls the configured model, including the cloud
service when `LLM_MODEL=gemma4:31b-cloud`.

Laptop inference is disabled for this test. The runner requires cloud Gemma4 or
an explicitly configured SSH tunnel before connecting the bot and never falls
back to a laptop model. Ollama Cloud requires account credits; HTTP 402 is
recorded as a failed run. GPU mode uses the model served through port 18000. Optional
`REDSTONE_TEST_REASONING_EFFORT` sends the endpoint's reasoning control for this
run only; ordinary agent settings remain unchanged.

The dedicated `RedstoneLLMTest` account's inventory is cleared between cycles.
Only its single initially empty target is edited; cleanup runs on failure too.
Do not run two copies simultaneously. Connection lifecycle, chat, discovery and
screenshots are outside this test's eight-tool scope. The ordinary unit tests
remain deterministic and do not contact an LLM.

`MC_TOOL_PROFILE=redstone` selects the workshop interface. Survival tools remain
available with `MC_TOOL_PROFILE=survival` for earlier experiments. The production
entry point defaults to redstone; the HTTP class's default retains compatibility
with existing embedded survival clients.

| Tool | Operation |
| --- | --- |
| `walk_to` | Bounded walking without digging, bridging or teleporting |
| `look_at` | Turn toward a point |
| `get_inventory` | Read item slots and held item |
| `get_creative_item` | Create a registry item stack in an empty or explicitly chosen slot |
| `equip_item` | Select an existing stack |
| `place_block` | Place one item against a chosen supporting face; return actual state |
| `remove_block` | Break one reachable block and verify empty space |
| `inspect_block` | Read exact block properties |
| `lookup_registry`, `find_blocks`, `observe`, `screenshot` | Discover identifiers and observe the world |

Connection, status, respawn and chat tools support the existing harness. The
redstone profile excludes survival macros, crafting, interaction/configuration
tools and operator commands. Mutations share the existing action lock and
cancellation path. Walking never modifies terrain. Placement rejects occupied,
unloaded, obstructed and out-of-reach targets. Configuration via right-click,
arbitrary block-state placement and flying are deferred.

## Knowledge and memory

[knowledge/redstone-basics.md](knowledge/redstone-basics.md) describes component
behavior and tool contracts without supplying circuit layouts. Both CLI and
dashboard load it once per agent instance via `AGENT_KNOWLEDGE_FILE`; Docker
images include it. Set `AGENT_KNOWLEDGE_FILE=` to run without it, or set another
path for an ablation. A missing configured file fails explicitly. Telemetry
records the content hash so knowledge changes can be tracked.

The default memory namespace is `redstone`, separate from survival experience.
The existing `save_skill` verifies inventory goals only. Circuit verification,
tick-level traces, task resets and benchmark scoring are deliberately future work.

Sources: [Paper releases](https://fill.papermc.io/v3/projects/paper),
[Mineflayer versions](https://github.com/PrismarineJS/mineflayer/blob/master/lib/version.js),
[Paper Java requirements](https://docs.papermc.io/paper/getting-started/).
