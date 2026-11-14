import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import pathfinderPlugin from 'mineflayer-pathfinder';
import type { BotManager } from '../bot-manager.js';
import { errorResult } from '@yearn-for-mines/shared';
import { messageOf, outcome } from './outcome.js';

const { goals, Movements } = pathfinderPlugin;

export function registerExploreTool(server: McpServer, manager: BotManager): void {
  server.registerTool('explore', {
    title: 'Explore',
    description: 'Walk toward new terrain in a random horizontal direction without digging or placing. Reports actual movement and whether the target was reached; partial exploration is not a completed action.',
    inputSchema: { distance: z.number().min(1).max(128).default(20) },
  }, async ({ distance }, extra) => manager.runAction(extra.signal, async signal => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    const previous = bot.pathfinder.movements;
    const start = bot.entity.position.clone();
    const angle = Math.random() * Math.PI * 2;
    const x = Math.floor(start.x) + Math.round(Math.cos(angle) * distance);
    const z = Math.floor(start.z) + Math.round(Math.sin(angle) * distance);
    let reason = '';
    try {
      const movements = new Movements(bot);
      movements.canDig = false;
      movements.allow1by1towers = false;
      movements.scafoldingBlocks = [];
      bot.pathfinder.setMovements(movements);
      try { await bot.pathfinder.goto(new goals.GoalXZ(x, z)); }
      catch (error) { reason = messageOf(error); }
      signal.throwIfAborted();
      const end = bot.entity.position;
      const moved = Math.hypot(end.x - start.x, end.z - start.z);
      const reached = Math.floor(end.x) === x && Math.floor(end.z) === z;
      return outcome(bot, reached ? 'success' : moved >= 1 ? 'partial' : 'failed',
        reached ? 'Exploration target reached.' : reason || 'Exploration target was not reached.',
        { target: { x, z }, targetReached: reached, distanceMoved: moved });
    } catch (error) {
      signal.throwIfAborted();
      return outcome(bot, 'failed', messageOf(error));
    } finally {
      if (previous) bot.pathfinder.setMovements(previous);
    }
  }));
}
