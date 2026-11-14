import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '@yearn-for-mines/shared';
import { Vec3 } from 'vec3';
import { BotManager } from './bot-manager.js';
import { registerRedstoneTools } from './tools/redstone.js';

const config = loadConfig();
const manager = new BotManager();
const server = new McpServer({ name: 'redstone-smoke', version: '1' });
registerRedstoneTools(server, manager);
const client = new Client({ name: 'redstone-smoke', version: '1' });
const [a, b] = InMemoryTransport.createLinkedPair();
const created: Array<{ position: Vec3; expected: string }> = [];

async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 25000 });
  assert(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
  const content = result.content as Array<{ type: string; text: string }>;
  const data = JSON.parse(content[0].text);
  console.log(`${name}: ${JSON.stringify(data)}`);
  return data;
}

try {
  await server.connect(a); await client.connect(b);
  const connected = await manager.connect({ ...config.minecraft, username: 'RedstoneSmoke' });
  assert(connected.success, connected.error);
  const bot = manager.currentBot!;
  const timeout = setTimeout(() => manager.disconnect(), 60000);
  try {
    await bot.waitForChunksToLoad();
    await bot.waitForTicks(10);
    assert.equal(bot.game.gameMode, 'creative');
    await bot.creative.clearInventory(); // Dedicated test account; keep repeated runs independent.
    console.log(`Connected to ${bot.version}, creative, at ${bot.entity.position}`);
    const start = bot.entity.position.floored();
    await call('walk_to', { position: start.offset(3, 0, 0), distance: 1 });
    assert(bot.entity.position.distanceTo(start) > 1.5, 'Walking must actually move the bot.');
    const origin = bot.entity.position.floored();
    const candidates = [new Vec3(2, 0, 0), new Vec3(-2, 0, 0), new Vec3(0, 0, 2), new Vec3(0, 0, -2)];
    const target = candidates.map(delta => origin.plus(delta)).find(p => {
      const below = bot.blockAt(p.offset(0, -1, 0));
      return bot.blockAt(p)?.name === 'air' && bot.blockAt(p.offset(0, 1, 0))?.name === 'air' && below?.boundingBox === 'block';
    });
    assert(target, 'No empty supported location near spawn; move the smoke bot to a clear flat patch.');
    for (const item of ['stone', 'redstone', 'piston', 'observer']) {
      const stack = await call('get_creative_item', { item, count: 1 });
      await call('get_inventory');
      await call('equip_item', { slot: stack.slot });
      await call('look_at', { x: target.x + 0.5, y: target.y + 0.5, z: target.z + 0.5 });
      const expected = item === 'redstone' ? 'redstone_wire' : item;
      created.push({ position: target, expected });
      const placed = await call('place_block', { item, position: target });
      assert.equal(placed.block.name, expected);
      const observed = await call('inspect_block', { position: target });
      assert.equal(observed.name, expected);
      if (item === 'piston' || item === 'observer') assert.equal(typeof observed.properties.facing, 'string');
      await call('remove_block', { position: target });
      created.pop();
      assert.equal((await call('inspect_block', { position: target })).name, 'air');
    }
    console.log('PASS: real-server creative inventory, equipment, walking, placement, inspection and removal.');
  } finally { clearTimeout(timeout); }
} finally {
  for (const { position, expected } of created.reverse()) {
    if (manager.currentBot?.blockAt(position)?.name === expected) {
      try { await call('remove_block', { position }); } catch (error) { console.error('Cleanup failed:', error); }
    }
  }
  if (manager.isConnected) manager.disconnect();
  await client.close(); await server.close();
}
