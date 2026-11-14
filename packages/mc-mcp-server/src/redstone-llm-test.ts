import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LlmClient, assertRemoteGemma, loadConfig, withDeadline, type LlmMessage, type LlmResponse } from '@yearn-for-mines/shared';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { BotManager } from './bot-manager.js';
import { registerRedstoneTools } from './tools/redstone.js';
import { BUILDING_TOOLS, checkTestScope, verifyToolEffect, type BuildingTool, type ToolState, type ToolTrial } from './testing/tool-verification.js';

const config = loadConfig();
const reasoningEffort = process.env.REDSTONE_TEST_REASONING_EFFORT;
const llm = new LlmClient({ ...config.llm, temperature: 0, reasoningEffort });
const manager = new BotManager();
const server = new McpServer({ name: 'redstone-llm-test', version: '1' });
registerRedstoneTools(server, manager);
const client = new Client({ name: 'redstone-llm-test', version: '1' });
const [a, b] = InMemoryTransport.createLinkedPair();
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const reportPath = resolve(repoRoot, process.env.REDSTONE_TEST_REPORT ?? 'results/redstone-tools-llm.json');
const items = ['stone', 'redstone', 'repeater', 'piston', 'observer'];
const report: any = { startedAt: new Date().toISOString(), status: 'running', model: llm.model, reasoningEffort, roundsRequired: 5,
  inferenceMode: config.llm.inferenceMode, baseUrl: llm.baseUrl, enableThinking: config.llm.enableThinking,
  scope: [...BUILDING_TOOLS], excluded: ['lifecycle', 'chat', 'discovery', 'screenshot'], llmCalls: 0, turns: [], attempts: [], rounds: [], counts: Object.fromEntries(BUILDING_TOOLS.map(name => [name, 0])), passed: false };
let target: Vec3 | undefined;
let ownsTarget = false;
const interrupted = new AbortController();
const interrupt = () => interrupted.abort(new Error('Test interrupted'));
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

function state(bot: Bot): ToolState {
  const block = target ? bot.blockAt(target) : null;
  return { position: bot.entity.position.clone(), yaw: bot.entity.yaw, pitch: bot.entity.pitch,
    eyeHeight: (bot.entity as Bot['entity'] & { eyeHeight?: number }).eyeHeight ?? 1.62,
    inventory: bot.inventory.items().map(i => ({ slot: i.slot, name: i.name, count: i.count })),
    heldItem: bot.heldItem?.name ?? null, block: block ? { name: block.name, properties: block.getProperties() } : null };
}
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

async function checkpoint() {
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}

try {
  assertRemoteGemma(config.llm);
  await server.connect(a); await client.connect(b);
  const timeoutMs = Number(process.env.REDSTONE_TEST_TIMEOUT_MS ?? 900000);
  assert(Number.isFinite(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 3600000, 'Invalid REDSTONE_TEST_TIMEOUT_MS');
  await withDeadline(async signal => {
    const cancel = () => manager.cancelAction(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const connected = await manager.connect({ ...config.minecraft, username: 'RedstoneLLMTest' });
      assert(connected.success, connected.error);
      const bot = manager.currentBot!;
      let chunkTimeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([bot.waitForChunksToLoad(), new Promise<never>((_, reject) => {
          chunkTimeout = setTimeout(() => reject(new Error('Terrain did not load within 30 seconds.')), 30000);
        })]);
      } finally { clearTimeout(chunkTimeout); }
      await bot.waitForTicks(10);
      assert.equal(bot.game.gameMode, 'creative');
      report.minecraftVersion = config.minecraft.version;
      const origin = bot.entity.position.floored();
      // Find a genuinely empty 7x5 patch; never clear existing structures for a test.
      const clear = (p: Vec3) => bot.blockAt(p)?.name === 'air' && bot.blockAt(p.offset(0, 1, 0))?.name === 'air' && bot.blockAt(p.offset(0, -1, 0))?.boundingBox === 'block';
      assert(Array.from({ length: 7 }, (_, x) => x - 3).every(x => Array.from({ length: 5 }, (_, z) => z - 1).every(z => clear(origin.offset(x, 0, z)))), 'Need a clear, flat patch around the test bot spawn.');
      target = origin.offset(0, 0, 2);
      report.position = target;
      const tools = (await client.listTools()).tools.map(tool => ({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema as Record<string, unknown> }));
      for (let round = 0; round < items.length; round++) {
        signal.throwIfAborted();
        await bot.creative.clearInventory(); // Dedicated test account, never the dashboard bot.
        const item = items[round];
        const trial: ToolTrial = { item, block: item === 'redstone' ? 'redstone_wire' : item, position: target,
          walkTarget: origin.offset(round % 2 === 0 ? -2 : 2, 0, 0) };
        const verified = new Set<BuildingTool>();
        let inspectedPlacedBlock = false;
        const summary: any = { round: round + 1, ...trial, verified: [], passed: false };
        report.rounds.push(summary);
        const messages: LlmMessage[] = [{ role: 'system', content: `You are testing Minecraft building tools in a real creative world. Choose and execute the tool calls yourself using their API schemas. Make actual calls, not descriptions. Each round must successfully use all eight supplied tools. Obtain exactly one test item (count=1, no explicit inventory slot), read inventory and use its observed slot to equip it, walk to the waypoint with distance=0.5, look at the block center, place on the ground at the test position, inspect the placed block, and remove it. Inspect before removing. Do not replace a required tool with another tool's side effect. Use only the supplied coordinates and item. Calls execute sequentially; wait for results when you need an inventory slot. If a call fails, inspect feedback and correct the next call. Be concise and call the first tool now.` },
          { role: 'user', content: `Round ${round + 1}/5. Test specification: ${JSON.stringify(trial)}. Block center: ${JSON.stringify(target.offset(0.5, 0.5, 0.5))}. Current state: ${JSON.stringify(state(bot))}` }];
        console.log(`Round ${round + 1}/5: ${item}`);
        for (let turn = 0; turn < 12; turn++) {
          signal.throwIfAborted();
          report.llmCalls++;
          const requestStarted = Date.now();
          await checkpoint();
          const response = await llm.chat(messages, tools, false, { signal }) as unknown as LlmResponse;
          const message = response.choices?.[0]?.message;
          assert(message, 'LLM returned no message');
          report.turns.push({ round: round + 1, turn: turn + 1, elapsedMs: Date.now() - requestStarted, finishReason: response.choices[0].finish_reason, usage: response.usage, message });
          messages.push({ role: 'assistant', content: message.content, tool_calls: message.tool_calls?.map(call => ({ ...call, type: 'function' as const })) });
          const calls = llm.parseToolCalls(response);
          if (!calls.length) messages.push({ role: 'user', content: 'Use API tool calls to finish the required operations. A written claim cannot pass the test.' });
          for (const call of calls) {
            const before = state(bot);
            const attempt: any = { round: round + 1, turn: turn + 1, name: call.name, args: call.args, before, startedAt: new Date().toISOString(), verified: false };
            report.attempts.push(attempt);
            let feedback: string;
            try {
              if (call.argumentError) throw new Error(call.argumentError);
              checkTestScope(call.name, call.args, trial, before);
              attempt.executed = true;
              if (call.name === 'place_block') ownsTarget = true;
              const result = await client.callTool({ name: call.name, arguments: call.args }, undefined, { timeout: 25000, signal });
              attempt.result = result;
              const after = state(bot);
              attempt.after = after;
              if (result.isError) { attempt.toolError = true; throw new Error(JSON.stringify(result.content)); }
              const text = (result.content as Array<{ type: string; text?: string }>).find(c => c.type === 'text')?.text;
              try { verifyToolEffect(call.name as BuildingTool, call.args, JSON.parse(text ?? '{}'), before, after, trial); }
              catch (error) { attempt.verificationError = true; throw error; }
              attempt.verified = true;
              verified.add(call.name as BuildingTool);
              if (call.name === 'inspect_block' && after.block?.name === trial.block) inspectedPlacedBlock = true;
              if (call.name === 'remove_block') ownsTarget = false;
              report.counts[call.name]++;
              feedback = text ?? '{}';
            } catch (error) {
              attempt.error = errorMessage(error);
              feedback = JSON.stringify({ isError: true, error: attempt.error });
            }
            attempt.elapsedMs = Date.now() - Date.parse(attempt.startedAt);
            messages.push({ role: 'tool', tool_call_id: call.id, content: feedback });
            console.log(`  ${call.name}: ${attempt.verified ? 'PASS' : `FAIL ${attempt.error}`}`);
          }
          summary.verified = [...verified];
          summary.passed = BUILDING_TOOLS.every(name => verified.has(name)) && inspectedPlacedBlock && state(bot).block?.name === 'air';
          await checkpoint();
          if (summary.passed) break;
          messages.push({ role: 'user', content: `Still required: ${BUILDING_TOOLS.filter(name => !verified.has(name)).join(', ') || 'inspect while the block is present and finish with empty space'}. Current state: ${JSON.stringify(state(bot))}` });
        }
        assert(summary.passed, `Round ${round + 1} failed to complete within 12 model turns.`);
      }
      report.passed = report.rounds.length === 5 && report.rounds.every((round: any) => round.passed)
        && BUILDING_TOOLS.every(name => report.counts[name] >= 5) && !report.attempts.some((attempt: any) => attempt.verificationError);
    } finally { signal.removeEventListener('abort', cancel); }
  }, timeoutMs, interrupted.signal);
} catch (error) { report.error = errorMessage(error); report.passed = false; }
finally {
  try {
    const bot = manager.currentBot;
    if (bot && target && ownsTarget && bot.blockAt(target)?.name !== 'air') {
      const cleanup = await client.callTool({ name: 'remove_block', arguments: { position: target } }, undefined, { timeout: 25000 });
      assert(!cleanup.isError && bot.blockAt(target)?.name === 'air', 'Test block cleanup failed');
    }
    if (bot) await bot.creative.clearInventory();
    report.cleanup = 'passed';
  } catch (error) { report.cleanup = errorMessage(error); report.passed = false; }
  if (manager.isConnected) manager.disconnect();
  await client.close(); await server.close();
  report.endedAt = new Date().toISOString();
  report.status = report.passed ? 'passed' : 'failed';
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
  await checkpoint();
  console.table(report.counts);
  console.log(`${report.passed ? 'PASS' : 'FAIL'}: ${reportPath}${report.error ? `\n${report.error}` : ''}`);
  process.exitCode = report.passed ? 0 : 1;
}
