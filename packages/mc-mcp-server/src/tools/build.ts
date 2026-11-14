import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { Vec3 } from 'vec3';
import type { BotManager } from '../bot-manager.js';
import { errorResult } from '@yearn-for-mines/shared';
import { outcome, waitForState, messageOf } from './outcome.js';

const FACES = [new Vec3(0, 1, 0), new Vec3(0, -1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

export function registerBuildTool(server: McpServer, manager: BotManager): void {
  server.registerTool('build', {
    title: 'Build',
    description: 'Place one block from inventory at integer targetPos, attaching to a solid neighboring face within reach. Verifies the placed block. Does not navigate or replace occupied blocks.',
    inputSchema: { blockType: z.string(), targetPos: z.object({ x: z.number().int(), y: z.number().int(), z: z.number().int() }) },
  }, async ({ blockType, targetPos }, extra) => manager.runAction(extra.signal, async signal => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try {
      const pos = new Vec3(targetPos.x, targetPos.y, targetPos.z);
      const existing = bot.blockAt(pos);
      if (!existing) return outcome(bot, 'failed', 'Target block is in unloaded terrain.');
      if (existing.name === blockType) return outcome(bot, 'success', 'Target already contains the requested block.', { targetReached: true });
      if (!['air', 'cave_air', 'void_air', 'water', 'lava'].includes(existing.name)) return outcome(bot, 'failed', 'Target is occupied.');
      const item = bot.inventory.items().find(item => item.name === blockType);
      if (!item) return outcome(bot, 'failed', `No ${blockType} in inventory.`);
      if (bot.entity.position.distanceTo(pos) > 5) return outcome(bot, 'failed', 'Target is outside placement reach.');
      for (const face of FACES) {
        const reference = bot.blockAt(pos.minus(face));
        if (!reference || reference.boundingBox !== 'block') continue;
        signal.throwIfAborted();
        await bot.equip(item, 'hand');
        await bot.placeBlock(reference, face);
        const reached = await waitForState(() => bot.blockAt(pos)?.name === blockType, 1500, signal);
        return outcome(bot, reached ? 'success' : 'failed', reached ? `Placed ${blockType}.` : 'Server did not confirm the requested block at target.', { target: targetPos, targetReached: reached });
      }
      return outcome(bot, 'failed', 'No solid neighboring face to attach to.');
    } catch (error) {
      signal.throwIfAborted();
      return outcome(bot, 'failed', messageOf(error));
    }
  }));
}
