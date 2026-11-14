# Minecraft harness review — November 6, 2026

## Albert branch

The local `albert` branch was stale at `08f13d7`. After fetching, `origin/albert` was `db3f646`, with two commits beyond the common ancestor `ed80aae`: implementation `a788633` and documentation `db3f646`. `main` also had its own Docker commit, `39534e0`.

The remote branch contains substantial improvements worth retaining. Its coordinated source, tests, runtime configuration, Docker wiring, telemetry, and experience-memory changes are incorporated into this working tree. The Compose changes were combined with main's environment-based model configuration; the existing lockfile already matched Albert's. No branches were switched or merged, and no commit was created. The pre-existing edit to `scripts/dev-up-deps.mjs` was preserved.

| Finding in the original harness | Implemented behavior |
| --- | --- |
| Craft amounts were passed as recipe execution counts | Existing output inventory and recipe yield determine the number of executions; success checks the final target. |
| Failed and partial actions could report success | Core actions return explicit failures; dependent calls are skipped before replanning. |
| Timed-out actions could overlap retries | Cancellation reaches MCP actions, which retain bot ownership until they settle. |
| History pruning could orphan tool replies | Complete turns are retained; every planned tool call gets a reply. |
| Memory stored prose with mismatched service arguments | Full action traces, outcome labels, scoped recall, atomic local checkpoints and retryable uploads preserve evidence. |
| Observation and runtime wiring were incomplete | Status includes hazards and events; service URLs/configuration and dashboard execution are connected. |

`PERFORMANCE_REVIEW.md` and `BENCHMARKS.md` retain the remote branch's historical audit and experiment protocol. Their historical results are not new live-world measurements from this review. The author's machine-specific migration claim was removed from `MEMORY.md`; these source changes perform no data migration.

## Additional changes in this review

- Removed handwritten gameplay procedures from the system prompt, recipe lookup's acquisition guide, and memory bootstrapping. Recipe queries report game-registry facts instead of a supplied skill curriculum.
- Added read-only `lookup_registry`, `find_blocks`, and `observe` tools. These make valid identifiers, loaded targets and terrain discoverable.
- Added local `save_skill` for completed inventory subtasks. The model chooses the task, action range, postconditions and optional summary; the harness archives actual executed actions and checks fresh connected inventory. Targets already satisfied at the starting boundary, invented actions, and failed-only traces cannot become a demonstrated skill. A later overall-goal failure does not discard a verified subtask.
- Retained autonomous end-of-run reflection, search, exact trace inspection, failure memories, version/schema compatibility checks, and upload recovery. Read-only memory never exposes skill writes. Saved skills are evidence for adapting future plans, not automatically replayed programs.
- Replaced the duplicate interaction macro's crafting logic with the shared implementation, fixing its confusion between block IDs and item IDs.
- Reworked navigation to reject malformed coordinates, honor the explicit terrain-modification argument, and restore prior movement settings. Removed the fallback that silently enabled digging and bridging.
- Reworked combat to require observed death rather than treating a mocked attack or disappearing entity as a kill. Removed production checks for test mocks, kept attacks cancellable, and restored movement/listener state.
- Reworked placement to support neighboring side faces, reject occupied/unloaded targets, and verify the actual placed block. Table and furnace preparation now confirm exact block types instead of accepting any non-air block.
- Simplified exploration to one bounded navigation attempt, removed a hardcoded surface-height scan, and distinguished partial movement from reaching the chosen target.
- Bounded movement, combat, screenshot and placement inputs; registered the missing disconnect tool; removed the unused transport event manager.
- Validated edible items before consuming, checked expected container windows after activation, and cancelled held-item use when stopping an action.
- Corrected README's tool catalog, development commands and coverage claim.

## Validation and limits

Final validation passed: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test` (448 tests across 35 files), and `git diff --check`. The Python memory adapter and existing development script also passed syntax checks. Local-server tests needed permission to bind localhost outside the sandbox. Regression cases exercise the real MCP SDK for tool registration, schema rejection, discovery, quantity handling, and cancellation. Memory fixtures verify save/recall/read behavior, interrupted traces, read-only operation, failed uploads and successful subtasks within failed overall runs. Other cases verify navigation policy, side-face placement, failed placement confirmation, edible items and observed combat outcomes.

The locked dependency install populated the workspace but pnpm reported unapproved esbuild install scripts; no script-approval policy was changed. The installed binaries passed the build and tests.

Tests use simulated world/service state. This review does not establish a live Minecraft success rate, native-renderer compatibility on this machine, MemPalace upgrade safety, or a model's ability to generalize learned skills. Use the cold/warm-memory protocol in `BENCHMARKS.md` for those measurements.

Current deliberate boundaries:

- Inventory postconditions are deterministic. Free-form goals still use periodic LLM verification and may need stronger task-specific world checks.
- `save_skill` currently verifies inventory subtasks. Structure-building, navigation and combat skills remain episode evidence rather than independently certified subtask skills.
- Mineflayer tools implement execution mechanics such as collection, pathfinding, crafting-table preparation and a limited smelting catalog. The model discovers how to compose them; this is not learning raw game controls or arbitrary executable code.
- Memory retrieval requires compatible namespace, Minecraft version and tool schemas. Old memories may remain stored without being eligible for recall after tool changes.
- Context budgets use character estimates; one unusually large active turn can exceed the estimate.
- One controller should own a bot. Action locking prevents simultaneous mutations, but it does not coordinate competing high-level goals from multiple controllers.
