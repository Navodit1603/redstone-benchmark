import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { BotManager } from '../bot-manager.js';
import { McpHttpServer } from '../http-transport.js';

const target = new Vec3(2, 64, 0);

function fixture() {
  const registry = minecraftData('26.1.2');
  const world = new Map<string, any>();
  const block = (name: string, position: Vec3, properties = {}) => ({
    name, position, stateId: registry.blocksByName[name]?.defaultState ?? 0,
    boundingBox: name === 'air' || name === 'redstone_wire' ? 'empty' : 'block',
    getProperties: () => properties,
  });
  world.set(target.minus(new Vec3(0, 1, 0)).toString(), block('stone', target.offset(0, -1, 0)));
  const slots: any[] = Array(46).fill(null);
  let sneak = false;
  const bot: any = {
    registry, game: { gameMode: 'creative' }, entity: { position: new Vec3(0, 64, 0), eyeHeight: 1.62 },
    inventory: { slots, items: () => slots.filter(Boolean) }, heldItem: null,
    creative: { setInventorySlot: vi.fn(async (slot, item) => { slots[slot] = Object.assign(item, { slot }); }) },
    blockAt: vi.fn((p: Vec3) => world.get(p.toString()) ?? block('air', p)),
    blockAtCursor: vi.fn(() => world.get(target.offset(0, -1, 0).toString())),
    world: { raycast: vi.fn(() => null) },
    equip: vi.fn(async (item) => { bot.heldItem = item; }),
    unequip: vi.fn(async () => { bot.heldItem = null; }),
    lookAt: vi.fn(async () => {}), waitForTicks: vi.fn(async () => {}),
    getControlState: () => sneak, setControlState: vi.fn((_control, value) => { sneak = value; }),
    clearControlStates: vi.fn(),
    placeBlock: vi.fn(async () => world.set(target.toString(), block(bot.heldItem.name === 'redstone' ? 'redstone_wire' : bot.heldItem.name, target))),
    dig: vi.fn(async () => world.delete(target.toString())),
    pathfinder: { movements: { previous: true }, setMovements: vi.fn(), setGoal: vi.fn(), goto: vi.fn(async () => {}) },
  };
  const manager = new BotManager(); manager.setBot(bot as Bot);
  return { bot, manager, world, slots, block };
}

async function withClient(manager: BotManager, operation: (client: Client) => Promise<void>) {
  const http = new McpHttpServer(manager, { toolProfile: 'redstone' });
  const server = (http as unknown as { createMcpServer(): McpServer }).createMcpServer();
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  try { await operation(client); } finally { await client.close(); await server.close(); }
}

describe('creative redstone MCP interface', () => {
  it('exposes primitives without survival macros or block configuration', async () => {
    await withClient(new BotManager(), async client => {
      const names = (await client.listTools()).tools.map(tool => tool.name);
      expect(names).toEqual(expect.arrayContaining(['walk_to', 'look_at', 'get_inventory', 'get_creative_item', 'equip_item', 'place_block', 'remove_block', 'inspect_block', 'observe']));
      for (const name of ['build', 'interact', 'craft_items', 'gather_materials', 'craft_macro', 'interact_block_macro']) expect(names).not.toContain(name);
      expect((await client.callTool({ name: 'get_inventory', arguments: {} })).isError).toBe(true);
    });
  });

  it('uses empty inventory slots, validates stack sizes and requires explicit overwrites', async () => {
    const { bot, manager, slots } = fixture();
    slots[9] = { name: 'diamond', count: 1, slot: 9 };
    await withClient(manager, async client => {
      const give = (args: Record<string, unknown>) => client.callTool({ name: 'get_creative_item', arguments: args });
      expect((await give({ item: 'redstone', count: 64 })).isError).not.toBe(true);
      expect(slots[9].name).toBe('diamond'); expect(slots[10].name).toBe('redstone');
      for (const args of [{ item: 'missing' }, { item: 'diamond_sword', count: 2 }, { item: 'stone', slot: 0 }, { item: 'stone', count: -1 }]) {
        expect((await give(args)).isError).toBe(true);
      }
      expect(bot.creative.setInventorySlot).toHaveBeenCalledTimes(1);
      expect((await give({ item: 'stone', slot: 9 })).isError).not.toBe(true);
      expect(slots[9].name).toBe('stone');
    });
  });

  it('verifies wire placement by block identifier and restores sneak after rejection', async () => {
    const { bot, manager, world } = fixture();
    await withClient(manager, async client => {
      await client.callTool({ name: 'get_creative_item', arguments: { item: 'redstone' } });
      const result = await client.callTool({ name: 'place_block', arguments: { item: 'redstone', position: target } });
      expect(result.isError).not.toBe(true);
      expect(world.get(target.toString()).name).toBe('redstone_wire');
      expect(bot.getControlState('sneak')).toBe(false);
      expect((await client.callTool({ name: 'place_block', arguments: { item: 'redstone', position: target } })).isError).toBe(true);
      expect(bot.placeBlock).toHaveBeenCalledTimes(1);
      world.delete(target.toString());
      bot.placeBlock.mockRejectedValueOnce(new Error('Server rejected placement'));
      expect((await client.callTool({ name: 'place_block', arguments: { item: 'redstone', position: target } })).isError).toBe(true);
      expect(bot.getControlState('sneak')).toBe(false);
      expect(manager.actionState).toBe('idle');
    });
  });

  it('rejects obstructed and unloaded placements without sending placement packets', async () => {
    const { bot, manager } = fixture();
    await withClient(manager, async client => {
      await client.callTool({ name: 'get_creative_item', arguments: { item: 'stone' } });
      bot.blockAtCursor.mockReturnValue(null);
      expect((await client.callTool({ name: 'place_block', arguments: { item: 'stone', position: target } })).isError).toBe(true);
      bot.blockAt.mockReturnValue(null);
      expect((await client.callTool({ name: 'place_block', arguments: { item: 'stone', position: target } })).isError).toBe(true);
      expect(bot.placeBlock).not.toHaveBeenCalled();
      expect(bot.getControlState('sneak')).toBe(false);
    });
  });

  it('removes collisionless wire while refusing a solid obstruction', async () => {
    const { bot, manager, world, block } = fixture();
    world.set(target.toString(), block('redstone_wire', target));
    await withClient(manager, async client => {
      bot.world.raycast.mockReturnValueOnce(block('stone', new Vec3(1, 65, 0)));
      expect((await client.callTool({ name: 'remove_block', arguments: { position: target } })).isError).toBe(true);
      expect(bot.dig).not.toHaveBeenCalled();
      expect((await client.callTool({ name: 'remove_block', arguments: { position: target } })).isError).not.toBe(true);
      expect(bot.unequip).toHaveBeenCalledWith('hand');
      expect(bot.dig).toHaveBeenCalledWith(expect.objectContaining({ name: 'redstone_wire' }), true, 'auto');
      expect(world.has(target.toString())).toBe(false);
    });
  });

  it('disables terrain edits when walking and restores previous movements on failure', async () => {
    const { bot, manager } = fixture();
    bot.pathfinder.goto.mockRejectedValueOnce(new Error('No path'));
    await withClient(manager, async client => {
      const result = await client.callTool({ name: 'walk_to', arguments: { position: target } });
      expect(result.isError).toBe(true);
      expect(bot.pathfinder.setMovements.mock.calls[0][0]).toMatchObject({ canDig: false, allow1by1towers: false, scafoldingBlocks: [], canOpenDoors: false });
      expect(bot.pathfinder.setMovements.mock.calls[1][0]).toEqual({ previous: true });
      expect(bot.clearControlStates).toHaveBeenCalled();
    });
  });

  it('blocks creative mutations in survival mode', async () => {
    const { bot, manager } = fixture(); bot.game.gameMode = 'survival';
    await withClient(manager, async client => {
      expect((await client.callTool({ name: 'get_creative_item', arguments: { item: 'stone' } })).isError).toBe(true);
      expect(bot.creative.setInventorySlot).not.toHaveBeenCalled();
    });
  });
});
