import { isDeepStrictEqual } from 'node:util';

export const BUILDING_TOOLS = ['get_creative_item', 'get_inventory', 'equip_item', 'walk_to', 'look_at', 'place_block', 'inspect_block', 'remove_block'] as const;
export type BuildingTool = typeof BUILDING_TOOLS[number];
export interface Point { x: number; y: number; z: number }
export interface ToolState {
  position: Point;
  yaw: number;
  pitch: number;
  eyeHeight: number;
  inventory: Array<{ slot: number; name: string; count: number }>;
  heldItem: string | null;
  block: { name: string; properties: Record<string, unknown> } | null;
}
export interface ToolTrial { item: string; block: string; position: Point; walkTarget: Point }
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const samePoint = (a: unknown, b: Point): boolean => !!a && typeof a === 'object'
  && ['x', 'y', 'z'].every(key => (a as Record<string, unknown>)[key] === b[key as keyof Point]);

/** Scope the live test to its empty fixture and dedicated inventory. Rejections are recorded, never executed. */
export function checkTestScope(name: string, args: Record<string, unknown>, trial: ToolTrial, before: ToolState): void {
  if (!BUILDING_TOOLS.includes(name as BuildingTool)) throw new Error(`Tool '${name}' is outside this building-tool test.`);
  if (['place_block', 'inspect_block', 'remove_block'].includes(name) && !samePoint(args.position, trial.position)) throw new Error('Use the supplied test block position.');
  if (name === 'walk_to' && (!samePoint(args.position, trial.walkTarget) || args.distance !== 0.5)) throw new Error('Walk to the supplied waypoint with distance=0.5.');
  if (name === 'look_at' && !samePoint(args, { x: trial.position.x + 0.5, y: trial.position.y + 0.5, z: trial.position.z + 0.5 })) throw new Error('Look at the supplied block center.');
  if (['get_creative_item', 'place_block'].includes(name) && args.item !== trial.item) throw new Error(`This round tests '${trial.item}'.`);
  if (name === 'get_creative_item' && ((args.count !== undefined && args.count !== 1) || args.slot !== undefined)) throw new Error('Request count=1 in an automatically selected empty slot.');
  if (name === 'equip_item' && before.inventory.find(i => i.slot === args.slot)?.name !== trial.item) throw new Error('Equip the current test item using its observed slot.');
  if (name === 'place_block' && (before.block?.name !== 'air' || (args.attach_face !== undefined && args.attach_face !== 'up'))) throw new Error('Place on top of the ground at the empty test position.');
  if (name === 'remove_block' && before.block?.name !== trial.block) throw new Error('Only remove the block placed for this round; empty-space removals do not count.');
}

/** Check real bot/world state, independently of a tool's success message or the LLM's claims. */
export function verifyToolEffect(name: BuildingTool, args: Record<string, unknown>, data: any, before: ToolState, after: ToolState, trial: ToolTrial): void {
  const require = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
  switch (name) {
    case 'get_creative_item': {
      const stack = after.inventory.find(item => item.slot === data.slot);
      require(stack?.name === trial.item && stack.count === 1 && data.item === stack.name && data.count === stack.count, 'Inventory stack does not match the claimed creative item.');
      break;
    }
    case 'get_inventory': {
      const ordered = (items: ToolState['inventory']) => [...items].sort((a, b) => a.slot - b.slot);
      require(Array.isArray(data.items) && isDeepStrictEqual(ordered(data.items), ordered(after.inventory)) && data.heldItem === after.heldItem, 'Inventory response differs from actual inventory.');
      break;
    }
    case 'equip_item':
      require(after.heldItem === trial.item && data.heldItem === after.heldItem, 'The requested item is not actually held.');
      break;
    case 'walk_to':
      require(distance(before.position, after.position) > 1 && distance(after.position, trial.walkTarget) <= 1.5 && samePoint(data.position, after.position), 'Walking did not move the bot to the waypoint.');
      break;
    case 'look_at': {
      const delta = { x: Number(args.x) - after.position.x, y: Number(args.y) - after.position.y - after.eyeHeight, z: Number(args.z) - after.position.z };
      const length = Math.hypot(delta.x, delta.y, delta.z);
      const dot = (-Math.sin(after.yaw) * Math.cos(after.pitch) * delta.x + Math.sin(after.pitch) * delta.y - Math.cos(after.yaw) * Math.cos(after.pitch) * delta.z) / length;
      require(Number.isFinite(dot) && dot > 0.999 && Math.abs(data.yaw - after.yaw) < 0.001 && Math.abs(data.pitch - after.pitch) < 0.001, 'Bot orientation does not point at the requested location.');
      break;
    }
    case 'place_block':
      require(before.block?.name === 'air' && after.block?.name === trial.block && data.placed === true && data.block?.name === after.block.name, 'The requested block was not actually placed.');
      if (['observer', 'piston', 'repeater'].includes(trial.item)) require(typeof after.block?.properties.facing === 'string', 'Directional block has no observed facing.');
      break;
    case 'inspect_block':
      require(after.block && samePoint(data.position, trial.position) && data.name === after.block.name && isDeepStrictEqual(data.properties, after.block.properties), 'Inspection differs from actual block state.');
      break;
    case 'remove_block':
      require(before.block?.name === trial.block && after.block?.name === 'air' && data.removed === true, 'The placed block was not actually removed.');
      break;
  }
}
