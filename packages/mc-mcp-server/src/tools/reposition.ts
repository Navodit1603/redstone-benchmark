import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import pathfinderPlugin from 'mineflayer-pathfinder';
import type { BotManager } from '../bot-manager.js';
import { errorResult } from '@yearn-for-mines/shared';
import { outcome, messageOf } from './outcome.js';
import { findClosestMatches } from '../utils/string-match.js';

const { goals, Movements } = pathfinderPlugin;

export function registerRepositionTool(server: McpServer, manager: BotManager): void {
  server.registerTool('reposition', {
    title: 'Reposition',
    description: 'Navigate near coordinates, a block ID, or an entity name. Terrain modification requires allowTerrainManipulation=true; failed navigation never enables it implicitly.',
    inputSchema: {
      target: z.string().min(1), isCoordinate: z.boolean().default(false),
      distance: z.number().min(0).max(32).default(2),
      allowTerrainManipulation: z.boolean().default(false),
    },
  }, async ({ target, isCoordinate, distance, allowTerrainManipulation }, extra) => manager.runAction(extra.signal, async signal => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    const previous = bot.pathfinder.movements;
    try {
      signal.throwIfAborted();
      let goal;
      if (isCoordinate) {
        const parts = target.split(',').map(part => part.trim());
        const coordinates = parts.map(Number);
        if (parts.length !== 3 || parts.some(part => !part) || coordinates.some(value => !Number.isFinite(value))) {
          return outcome(bot, 'failed', 'Coordinates must contain exactly three finite numbers: x,y,z.');
        }
        goal = new goals.GoalNear(coordinates[0], coordinates[1], coordinates[2], distance);
      } else {
        const blockId = bot.registry.blocksByName[target]?.id;
        if (blockId !== undefined) {
          const block = bot.findBlock({ matching: blockId, maxDistance: 128 });
          if (!block) return outcome(bot, 'failed', `Could not find ${target} nearby.`);
          goal = new goals.GoalGetToBlock(block.position.x, block.position.y, block.position.z);
        } else {
          const entity = Object.values(bot.entities).filter(entity => entity !== bot.entity && entity.isValid !== false
            && entity.name?.toLowerCase() === target.toLowerCase() && entity.position)
            .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0];
          if (!entity) {
            const suggestions = findClosestMatches(target, [...Object.keys(bot.registry.blocksByName), ...Object.keys(bot.registry.entitiesByName)], 3);
            return outcome(bot, 'failed', `Could not find block or entity '${target}' nearby. Did you mean: '${suggestions.join("', '")}'?`);
          }
          goal = new goals.GoalFollow(entity, distance);
        }
      }
      const movements = new Movements(bot);
      movements.canDig = allowTerrainManipulation;
      movements.allow1by1towers = allowTerrainManipulation;
      movements.allowFreeMotion = false;
      // Pathfinder can bridge without digging; disable placement as well when not requested.
      if (!allowTerrainManipulation) movements.scafoldingBlocks = [];
      bot.pathfinder.setMovements(movements);
      await bot.pathfinder.goto(goal);
      signal.throwIfAborted();
      return outcome(bot, 'success', `Successfully moved near ${target}.`);
    } catch (error) {
      signal.throwIfAborted();
      return outcome(bot, 'failed', `Failed to reach ${target}: ${messageOf(error)}`);
    } finally {
      if (previous) bot.pathfinder.setMovements(previous);
    }
  }));
}
