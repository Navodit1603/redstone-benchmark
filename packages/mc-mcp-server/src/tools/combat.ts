import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import pathfinderPlugin from 'mineflayer-pathfinder';
import type { BotManager } from '../bot-manager.js';
import { delay, errorResult } from '@yearn-for-mines/shared';
import { outcome, messageOf } from './outcome.js';

const { goals, Movements } = pathfinderPlugin;

export function registerCombatTool(server: McpServer, manager: BotManager): void {
  server.registerTool('combat', {
    title: 'Combat',
    description: 'Fight the nearest loaded entity matching target for up to 30 seconds. Success requires an observed death; losing sight or retreating is a failure.',
    inputSchema: { target: z.string().min(1), retreat_health: z.number().min(0).max(20).default(6) },
  }, async ({ target, retreat_health }, extra) => manager.runAction(extra.signal, async signal => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    const entity = Object.values(bot.entities).filter(entity => entity !== bot.entity && entity.isValid !== false
      && entity.name?.toLowerCase() === target.toLowerCase() && entity.position)
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0];
    if (!entity) return outcome(bot, 'failed', `No ${target} found nearby.`);
    const previous = bot.pathfinder.movements;
    let killed = false;
    const onDeath = (dead: typeof entity) => { if (dead === entity || (dead.id !== undefined && dead.id === entity.id)) killed = true; };
    bot.on('entityDead', onDeath);
    try {
      const movements = new Movements(bot);
      movements.canDig = false;
      movements.allow1by1towers = false;
      movements.scafoldingBlocks = [];
      bot.pathfinder.setMovements(movements);
      const weapon = bot.inventory.items().find(item => /_(sword|axe)$/.test(item.name));
      if (weapon) await bot.equip(weapon, 'hand');
      const cooldown = weapon?.name.endsWith('_axe') ? 1250 : 650;
      bot.pathfinder.setGoal(new goals.GoalFollow(entity, 2), true);
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        signal.throwIfAborted();
        if (killed || (entity.health !== undefined && entity.health <= 0)) return outcome(bot, 'success', `Observed ${target} die.`);
        if (bot.health <= retreat_health) return outcome(bot, 'failed', `Combat stopped at ${bot.health} health.`, { reason: 'low_health' });
        if (entity.isValid === false) return outcome(bot, 'failed', 'Target left loaded terrain; death was not confirmed.');
        if (bot.entity.position.distanceTo(entity.position) <= 3) {
          await bot.lookAt(entity.position.offset(0, entity.height / 2, 0));
          signal.throwIfAborted();
          bot.attack(entity);
        }
        await delay(cooldown, signal);
      }
      return outcome(bot, 'failed', `Combat with ${target} timed out; death was not confirmed.`);
    } catch (error) {
      signal.throwIfAborted();
      return outcome(bot, 'failed', messageOf(error));
    } finally {
      bot.removeListener('entityDead', onDeath);
      bot.pathfinder.setGoal(null);
      if (previous) bot.pathfinder.setMovements(previous);
    }
  }));
}
