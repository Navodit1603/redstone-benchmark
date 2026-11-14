import { Vec3 } from 'vec3';
import type { Bot } from 'mineflayer';
import { findValidPlacementSpot, navigateToBlock } from './interact-world.js';
import { messageOf, waitForState } from './outcome.js';

interface FindOrPlaceResult {
  tableBlock?: NonNullable<ReturnType<Bot['blockAt']>>;
  placedNewTable: boolean;
  error?: string;
}

/** Reuse a confirmed table, or place one inventory item and verify its exact block type. */
export async function findOrPlaceCraftingTable(bot: Bot, tableBlockId: number, signal?: AbortSignal): Promise<FindOrPlaceResult> {
  signal?.throwIfAborted();
  const nearby = bot.findBlock({ matching: tableBlockId, maxDistance: 32 });
  const existing = nearby && bot.blockAt(nearby.position);
  if (existing?.type === tableBlockId) return { tableBlock: existing, placedNewTable: false };
  const item = bot.inventory.items().find(item => item.name === 'crafting_table');
  if (!item) return { placedNewTable: false, error: 'No confirmed nearby crafting table or table item in inventory.' };
  const offsets = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1),
    new Vec3(2, 0, 0), new Vec3(-2, 0, 0), new Vec3(0, 0, 2), new Vec3(0, 0, -2)];
  const placement = findValidPlacementSpot(bot, bot.entity.position, offsets);
  if (!placement) return { placedNewTable: false, error: 'No valid nearby placement spot for a crafting table.' };
  try {
    if (!await navigateToBlock(bot, placement.refBlock.position, 2)) return { placedNewTable: false, error: 'Crafting table placement spot is unreachable.' };
    signal?.throwIfAborted();
    await bot.equip(item, 'hand');
    await bot.placeBlock(placement.refBlock, new Vec3(0, 1, 0));
    const confirmed = await waitForState(() => bot.blockAt(placement.pos)?.type === tableBlockId, 1500, signal);
    const table = bot.blockAt(placement.pos);
    if (!confirmed || table?.type !== tableBlockId) return { placedNewTable: false, error: 'Crafting table placement was not confirmed.' };
    return { tableBlock: table, placedNewTable: true };
  } catch (error) {
    signal?.throwIfAborted();
    return { placedNewTable: false, error: `Crafting table placement failed: ${messageOf(error)}` };
  }
}
