import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { Vec3 } from 'vec3';
import type { BotManager } from '../../bot-manager.js';
import { errorResult } from '@yearn-for-mines/shared';
import { craftToTarget } from '../craft_items.js';
import { findValidPlacementSpot, navigateToBlock } from '../interact-world.js';
import { outcome, waitForState, messageOf } from '../outcome.js';

/** Legacy entry point shares crafting logic instead of interpreting block IDs as item IDs. */
export function registerInteractBlockMacroTool(server: McpServer, manager: BotManager): void {
  server.registerTool('interact_block_macro', {
    title: 'Interact Block Macro',
    description: 'Find, navigate to and activate a block. Optionally craft/place it if missing. Does not transfer container contents. Cleanup only removes blocks placed by this call.',
    inputSchema: { block_name: z.string(), craft_if_missing: z.boolean().default(false),
      cleanup_block: z.boolean().default(false), cleanup_crafting_table: z.boolean().default(false) },
  }, async ({ block_name, craft_if_missing, cleanup_block, cleanup_crafting_table }, extra) => manager.runAction(extra.signal, async signal => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try {
      const blockId = bot.registry.blocksByName[block_name]?.id;
      if (blockId === undefined) return outcome(bot, 'failed', `Unknown block '${block_name}'.`);
      let block = bot.findBlock({ matching: blockId, maxDistance: 32 });
      let placed = false;
      if (!block) {
        if (!craft_if_missing) return outcome(bot, 'failed', `${block_name} not found nearby.`);
        const crafted = await craftToTarget(bot, block_name, 1, { signal, cleanupTable: cleanup_crafting_table });
        if (crafted.isError) return crafted;
        const offsets = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
        const placement = findValidPlacementSpot(bot, bot.entity.position, offsets);
        const item = bot.inventory.items().find(item => item.name === block_name);
        if (!placement || !item) return outcome(bot, 'failed', 'No valid placement spot or block item.');
        if (!await navigateToBlock(bot, placement.refBlock.position, 2)) return outcome(bot, 'failed', 'Placement spot is unreachable.');
        signal.throwIfAborted();
        await bot.equip(item, 'hand');
        await bot.placeBlock(placement.refBlock, new Vec3(0, 1, 0));
        if (!await waitForState(() => bot.blockAt(placement.pos)?.type === blockId, 1500, signal)) return outcome(bot, 'failed', 'Placement was not confirmed.');
        block = bot.blockAt(placement.pos);
        placed = true;
      }
      if (!block || !await navigateToBlock(bot, block.position, 2)) return outcome(bot, 'failed', 'Block is unreachable.');
      signal.throwIfAborted();
      await bot.lookAt(block.position);
      await bot.activateBlock(block);
      if (placed && cleanup_block) {
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
        const tool = bot.pathfinder.bestHarvestTool(block);
        if (tool) await bot.equip(tool, 'hand');
        signal.throwIfAborted();
        await bot.dig(block);
      }
      return outcome(bot, 'success', `Activated ${block_name}.`, { placed, cleanedUp: placed && cleanup_block });
    } catch (error) {
      signal.throwIfAborted();
      return outcome(bot, 'failed', messageOf(error));
    }
  }));
}
