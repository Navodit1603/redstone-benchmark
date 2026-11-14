import type { Bot } from 'mineflayer';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { Vec3 } from 'vec3';
import { createRequire } from 'node:module';
import type { Item } from 'prismarine-item';
import pathfinderPlugin from 'mineflayer-pathfinder';
import { dataResult, errorResult, type McpToolResult } from '@yearn-for-mines/shared';
import type { BotManager } from '../bot-manager.js';
import { messageOf, waitForState } from './outcome.js';

const { Movements, goals } = pathfinderPlugin;

const itemLoader = createRequire(import.meta.url)('prismarine-item') as (registry: Bot['registry']) => typeof Item;

const position = z.object({ x: z.number().int(), y: z.number().int().min(-64).max(319), z: z.number().int() });
const faces = {
  up: new Vec3(0, 1, 0), down: new Vec3(0, -1, 0),
  east: new Vec3(1, 0, 0), west: new Vec3(-1, 0, 0),
  south: new Vec3(0, 0, 1), north: new Vec3(0, 0, -1),
};
const air = new Set(['air', 'cave_air', 'void_air']);
const vector = (p: { x: number; y: number; z: number }) => new Vec3(p.x, p.y, p.z);
// Mineflayer adds eyeHeight at runtime; prismarine-entity's types omit it.
const eyePosition = (bot: Bot) => bot.entity.position.offset(0,
  (bot.entity as Bot['entity'] & { eyeHeight?: number }).eyeHeight ?? 1.62, 0);
const snapshot = (bot: Bot, p: Vec3) => {
  const block = bot.blockAt(p);
  return block ? { position: p, name: block.name, stateId: block.stateId, properties: block.getProperties() } : null;
};

/** Physical, single-operation tools. No recipes, circuit builders, commands or block activation. */
export function registerRedstoneTools(server: McpServer, manager: BotManager): void {
  const read = (operation: (bot: Bot) => McpToolResult) => {
    const bot = manager.currentBot;
    if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
    try { return operation(bot); } catch (error) { return errorResult(messageOf(error)); }
  };
  const act = (signal: AbortSignal, operation: (bot: Bot, signal: AbortSignal) => Promise<McpToolResult>) =>
    manager.runAction(signal, async signal => {
      const bot = manager.currentBot;
      if (!bot) return errorResult('[DISCONNECTED] Bot not connected');
      if (bot.game.gameMode !== 'creative') return errorResult('These workshop tools require creative mode.');
      try { signal.throwIfAborted(); return await operation(bot, signal); }
      catch (error) { signal.throwIfAborted(); return errorResult(messageOf(error)); }
    });

  server.registerTool('get_inventory', {
    description: 'List inventory slots, exact item names, counts, and the held item. Does not open a container.',
    annotations: { readOnlyHint: true }, inputSchema: {},
  }, async () => read(bot => dataResult({ items: bot.inventory.items().map(i => ({ slot: i.slot, name: i.name, count: i.count })), heldItem: bot.heldItem?.name ?? null })));

  server.registerTool('get_creative_item', {
    description: 'Obtain an exact registry item in creative inventory. Count is the resulting stack size, not an increment. Uses an empty slot unless slot is explicitly supplied (then replaces that slot). Does not equip it.',
    inputSchema: { item: z.string().min(1), count: z.number().int().min(1).max(64).default(1), slot: z.number().int().min(9).max(44).optional() },
  }, async ({ item, count, slot }, extra) => act(extra.signal, async (bot, signal) => {
    const definition = bot.registry.itemsByName[item];
    if (!definition) return errorResult(`Unknown item '${item}'. Use lookup_registry.`);
    if (count > definition.stackSize) return errorResult(`Maximum stack size for ${item} is ${definition.stackSize}.`);
    const destination = slot ?? Array.from({ length: 36 }, (_, i) => 9 + i).find(i => !bot.inventory.slots[i]);
    if (destination === undefined) return errorResult('Inventory full. Specify a slot to replace.');
    const Item = itemLoader(bot.registry);
    signal.throwIfAborted();
    await bot.creative.setInventorySlot(destination, new Item(definition.id, count));
    signal.throwIfAborted();
    const actual = bot.inventory.slots[destination];
    if (actual?.name !== item || actual.count !== count) return errorResult('Creative inventory update was rejected. Inspect inventory before retrying.');
    return dataResult({ slot: destination, item: actual.name, count: actual.count });
  }));

  server.registerTool('equip_item', {
    description: 'Equip an existing inventory slot into the main hand. Use get_inventory to find slot numbers.',
    inputSchema: { slot: z.number().int().min(9).max(44) },
  }, async ({ slot }, extra) => act(extra.signal, async bot => {
    const item = bot.inventory.slots[slot];
    if (!item) return errorResult(`Slot ${slot} is empty.`);
    await bot.equip(item, 'hand');
    return bot.heldItem?.name === item.name ? dataResult({ heldItem: bot.heldItem.name, slot: bot.heldItem.slot }) : errorResult('Server did not confirm the equipped item.');
  }));

  server.registerTool('inspect_block', {
    description: 'Read a loaded block at integer coordinates, including facing, powered, extended, delay and other available state properties. No action or configuration.',
    annotations: { readOnlyHint: true }, inputSchema: { position },
  }, async ({ position }) => read(bot => {
    const block = snapshot(bot, vector(position));
    return block ? dataResult(block) : errorResult('Block is outside loaded terrain.');
  }));

  server.registerTool('look_at', {
    description: 'Turn the bot to look at world coordinates. Does not move, place or activate anything.',
    inputSchema: { x: z.number(), y: z.number(), z: z.number() },
  }, async (point, extra) => act(extra.signal, async bot => {
    await bot.lookAt(vector(point), true);
    return dataResult({ yaw: bot.entity.yaw, pitch: bot.entity.pitch });
  }));

  server.registerTool('walk_to', {
    description: 'Walk near a feet position, at most 64 blocks away, with a 15 second navigation limit. Never digs, bridges, builds towers or opens doors. Does not fly or teleport.',
    inputSchema: { position, distance: z.number().min(0.5).max(3).default(1) },
  }, async ({ position, distance }, extra) => act(extra.signal, async (bot, signal) => {
    const target = vector(position);
    if (bot.entity.position.distanceTo(target) > 64) return errorResult('Target is more than 64 blocks away. Walk in shorter segments.');
    const previous = bot.pathfinder.movements;
    const movements = new Movements(bot);
    movements.canDig = false;
    movements.allow1by1towers = false;
    movements.scafoldingBlocks = [];
    movements.canOpenDoors = false;
    bot.pathfinder.setMovements(movements);
    const timeout = setTimeout(() => bot.pathfinder.setGoal(null), 15000);
    try {
      await bot.pathfinder.goto(new goals.GoalNear(target.x, target.y, target.z, distance));
      signal.throwIfAborted();
      if (bot.entity.position.distanceTo(target) > distance + 1) return errorResult('Navigation ended outside the requested area.');
      return dataResult({ position: bot.entity.position, targetReached: true });
    } finally {
      clearTimeout(timeout);
      bot.pathfinder.setGoal(null);
      bot.clearControlStates();
      if (previous) bot.pathfinder.setMovements(previous);
    }
  }));

  server.registerTool('place_block', {
    description: 'Place one inventory item at an empty integer position within reach. Item uses the inventory identifier (redstone places redstone_wire). attach_face is the clicked face of the supporting neighbor; default is its top face. Sneaks to avoid activating that neighbor. Placement aims at the face; directional orientation depends on bot position and normal Minecraft rules. Returns actual block properties. Does not configure facing or right-click settings.',
    inputSchema: { item: z.string().min(1), position, attach_face: z.enum(['up', 'down', 'east', 'west', 'south', 'north']).default('up') },
  }, async ({ item, position, attach_face }, extra) => act(extra.signal, async (bot, signal) => {
    const target = vector(position);
    const before = bot.blockAt(target);
    if (!before) return errorResult('Target is outside loaded terrain.');
    if (!air.has(before.name)) return errorResult(`Target occupied by ${before.name}; remove it explicitly first.`);
    const expected = item === 'redstone' ? ['redstone_wire'] : item === 'redstone_torch' ? ['redstone_torch', 'redstone_wall_torch'] : [item];
    if (!expected.some(name => bot.registry.blocksByName[name])) return errorResult('Item has no supported block placement mapping.');
    const stack = bot.inventory.items().find(stack => stack.name === item);
    if (!stack) return errorResult(`No ${item} in inventory. Use get_creative_item first.`);
    const face = faces[attach_face];
    const reference = bot.blockAt(target.minus(face));
    if (!reference || reference.boundingBox !== 'block') return errorResult('The selected supporting neighbor must have a solid block face.');
    const hit = reference.position.offset(0.5 + face.x / 2, 0.5 + face.y / 2, 0.5 + face.z / 2);
    if (eyePosition(bot).distanceTo(hit) > 4.5) return errorResult('Supporting face is outside reach. Walk closer.');
    await bot.equip(stack, 'hand');
    const wasSneaking = bot.getControlState('sneak');
    try {
      bot.setControlState('sneak', true);
      await bot.waitForTicks(2);
      signal.throwIfAborted();
      await bot.lookAt(hit, true);
      if (!bot.blockAtCursor(4.5)?.position.equals(reference.position)) return errorResult('Supporting face is obstructed. Move to a clear line of sight.');
      signal.throwIfAborted();
      await bot.placeBlock(reference, face);
      const confirmed = await waitForState(() => expected.includes(bot.blockAt(target)?.name ?? ''), 1500, signal);
      return confirmed ? dataResult({ placed: true, block: snapshot(bot, target) }) : errorResult(`Requested block not confirmed: ${JSON.stringify(snapshot(bot, target))}`);
    } finally { bot.setControlState('sneak', wasSneaking); }
  }));

  server.registerTool('remove_block', {
    description: 'Break one block at integer coordinates within reach using creative digging. Returns actual resulting state; no drops are promised. Does not navigate.',
    inputSchema: { position },
  }, async ({ position }, extra) => act(extra.signal, async (bot, signal) => {
    const target = vector(position);
    const block = bot.blockAt(target);
    if (!block) return errorResult('Target is outside loaded terrain.');
    if (air.has(block.name)) return dataResult({ removed: false, alreadyEmpty: true, block: snapshot(bot, target) });
    if (eyePosition(bot).distanceTo(target.offset(0.5, 0.5, 0.5)) > 4.5) return errorResult('Block is outside reach. Walk closer.');
    const eye = eyePosition(bot);
    const aim = target.offset(0.5, 0.5, 0.5);
    // Collisionless components such as dust have no raycast shape. Check for
    // intervening solids rather than requiring the target itself to intersect.
    // The synchronous world returns Block, despite its iterator-result declaration.
    const obstruction = bot.world.raycast(eye, aim.minus(eye).normalize(), eye.distanceTo(aim)) as unknown as { position: Vec3 } | null;
    if (obstruction && !obstruction.position.equals(target)) return errorResult('Block is obstructed. Move to a clear line of sight.');
    await bot.lookAt(aim, true);
    await bot.unequip('hand'); // Creative swords and tridents cannot break blocks.
    signal.throwIfAborted();
    await bot.dig(block, true, 'auto');
    const confirmed = await waitForState(() => air.has(bot.blockAt(target)?.name ?? ''), 1500, signal);
    return confirmed ? dataResult({ removed: true, block: snapshot(bot, target) }) : errorResult(`Removal not confirmed: ${JSON.stringify(snapshot(bot, target))}`);
  }));
}
