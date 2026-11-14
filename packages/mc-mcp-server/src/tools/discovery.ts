import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { dataResult, errorResult } from '@yearn-for-mines/shared';
import type { BotManager } from '../bot-manager.js';
import { buildObservation } from '../observation-builder.js';
import { messageOf } from './outcome.js';

/** Read-only game facts let the planner discover valid identifiers and nearby opportunities. */
export function registerDiscoveryTools(server: McpServer, manager: BotManager): void {
  server.registerTool('lookup_registry', {
    title: 'Look Up Registry',
    description: 'Search item, block or entity identifiers in the connected Minecraft registry. Returns matching names and IDs; exact blocks include hardness, drops and harvest-tool IDs. Performs no actions.',
    annotations: { readOnlyHint: true },
    inputSchema: { kind: z.enum(['item', 'block', 'entity']), query: z.string().min(1).max(120), limit: z.number().int().min(1).max(20).default(10) },
  }, async ({ kind, query, limit }) => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try {
      const entries: Array<{ id: number; name: string; displayName?: string }> = Object.values(kind === 'item'
        ? bot.registry.itemsByName : kind === 'block' ? bot.registry.blocksByName : bot.registry.entitiesByName);
      const needle = query.toLowerCase();
      const matches = entries.filter(entry => entry.name.includes(needle) || entry.displayName?.toLowerCase().includes(needle))
        .sort((a, b) => Number(b.name === needle) - Number(a.name === needle) || a.name.localeCompare(b.name));
      const exact = kind === 'block' ? bot.registry.blocksByName[needle] : undefined;
      return dataResult({ kind, query, totalMatches: matches.length,
        matches: matches.slice(0, limit).map(({ id, name, displayName }) => ({ id, name, displayName })),
        block: exact ? { name: exact.name, hardness: exact.hardness, diggable: exact.diggable, boundingBox: exact.boundingBox,
          drops: exact.drops, harvestTools: Object.keys(exact.harvestTools ?? {}).map(id => ({ id: Number(id), name: bot.registry.items[Number(id)]?.name })) } : undefined });
    } catch (error) { return errorResult(messageOf(error)); }
  });

  server.registerTool('find_blocks', {
    title: 'Find Blocks', description: 'Find nearest loaded blocks by exact registry name. Returns coordinates and distances without moving or mining. Empty results mean none were found in the loaded search area.',
    annotations: { readOnlyHint: true },
    inputSchema: { block_name: z.string(), max_distance: z.number().int().min(1).max(128).default(32), count: z.number().int().min(1).max(16).default(5) },
  }, async ({ block_name, max_distance, count }) => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try {
      const type = bot.registry.blocksByName[block_name];
      if (!type) return errorResult(`Unknown block '${block_name}'. Query lookup_registry for valid names.`);
      const blocks = bot.findBlocks({ matching: type.id, maxDistance: max_distance, count });
      return dataResult({ block: block_name, maxDistance: max_distance,
        blocks: blocks.map(position => ({ position, distance: bot.entity.position.distanceTo(position) })) });
    } catch (error) { return errorResult(messageOf(error)); }
  });

  server.registerTool('observe', {
    title: 'Observe', description: 'Inspect nearby terrain, inventory, entities and hazards without taking gameplay actions.',
    annotations: { readOnlyHint: true }, inputSchema: {},
  }, async () => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try { return dataResult(buildObservation(bot)); }
    catch (error) { return errorResult(messageOf(error)); }
  });
}
