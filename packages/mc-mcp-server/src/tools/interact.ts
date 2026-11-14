import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { BotManager } from '../bot-manager.js';
import { textResult, errorResult } from '@yearn-for-mines/shared';
import { buildObservation } from '../observation-builder.js';
import { formatObservation } from '../observation-formatter.js';
import { waitForState } from './outcome.js';
import { findClosestMatches } from '../utils/string-match.js';

export function registerInteractTool(server: McpServer, botManager: BotManager): void {
  server.registerTool('interact', {
    title: 'Interact',
    description: 'Eat a food item from inventory, sleep in a reachable bed, or activate a nearby block. Container opening is confirmed by its window; this tool does not transfer contents.',
    inputSchema: { action: z.enum(['eat', 'sleep', 'open']), target: z.string() },
  }, async ({ action, target }, extra) => botManager.runAction(extra.signal, async signal => {
    signal.throwIfAborted();
    const bot = botManager.currentBot;
    if (!bot) return errorResult('Bot not connected');

    try {
      if (action === 'eat') {
        const itemType = bot.registry.itemsByName[target];
        if (!itemType) {
          const suggestions = findClosestMatches(target, Object.keys(bot.registry.itemsByName), 3);
          const suggestionsStr = suggestions.length > 0 ? ` Did you mean: '${suggestions.join("', '")}'?` : '';
          return errorResult(formatObservation(buildObservation(bot, `Cannot eat: Unknown item '${target}'.${suggestionsStr}`)));
        }

        if (!bot.registry.foodsByName[target]) return errorResult(`'${target}' is not a food item in this Minecraft registry.`);
        const item = bot.inventory.items().find(i => i.name === target);
        if (!item) return errorResult(formatObservation(buildObservation(bot, `Cannot eat: no ${target} in inventory.`)));
        await bot.equip(item, 'hand');
        await bot.consume();
        return textResult(formatObservation(buildObservation(bot, `Ate ${target}.`)));
      }

      const blockType = bot.registry.blocksByName[target];
      if (!blockType) {
        const suggestions = findClosestMatches(target, Object.keys(bot.registry.blocksByName), 3);
        const suggestionsStr = suggestions.length > 0 ? ` Did you mean: '${suggestions.join("', '")}'?` : '';
        return errorResult(formatObservation(buildObservation(bot, `Cannot interact: Unknown block '${target}'.${suggestionsStr}`)));
      }

      const point = bot.findBlock({ matching: blockType.id, maxDistance: 5 });
      if (!point) return errorResult(formatObservation(buildObservation(bot, `Cannot interact: ${target} not in range.`)));

      if (action === 'sleep') {
        await bot.sleep(point);
        return textResult(formatObservation(buildObservation(bot, `Slept in ${target}.`)));
      }

      if (action === 'open') {
        await bot.lookAt(point.position);
        const previousWindow = bot.currentWindow;
        await bot.activateBlock(point);
        const expectsWindow = /(?:chest|barrel|furnace|smoker|hopper|dispenser|dropper|shulker_box|brewing_stand|crafting_table|anvil|enchanting_table|loom|stonecutter|grindstone|cartography_table|smithing_table)$/.test(target);
        if (expectsWindow && !await waitForState(() => bot.currentWindow !== null && bot.currentWindow !== previousWindow, 1500, signal)) {
          return errorResult('Container window did not open.');
        }
        return textResult(formatObservation(buildObservation(bot, `${expectsWindow ? 'Opened' : 'Activated'} ${target}.`)));
      }

      return errorResult(formatObservation(buildObservation(bot, `Unknown action ${action}.`)));
    } catch (error: any) {
      return errorResult(formatObservation(buildObservation(bot, `Failed to ${action} ${target}: ${error.message}`)));
    }
  }));
}
