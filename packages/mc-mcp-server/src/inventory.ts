import type { Bot } from 'mineflayer';

export function getInventoryCount(bot: Bot, itemName: string): number {
  return bot.inventory.items().reduce((count, item) => count + (item.name === itemName ? item.count : 0), 0);
}

export function inventoryCounts(bot: Bot): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of bot.inventory.items()) counts[item.name] = (counts[item.name] ?? 0) + item.count;
  return counts;
}
