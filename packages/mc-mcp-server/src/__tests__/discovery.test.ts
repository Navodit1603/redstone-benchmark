import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { BotManager } from '../bot-manager.js';
import { McpHttpServer } from '../http-transport.js';
import { registerDiscoveryTools } from '../tools/discovery.js';
import { registerRecipeLookupTool } from '../tools/recipe-table.js';

async function connected(server: McpServer, operation: (client: Client) => Promise<void>) {
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  try { await operation(client); }
  finally { await client.close(); await server.close(); }
}

describe('game discovery over MCP', () => {
  it('registers the real public tools, including disconnect and discovery', async () => {
    const http = new McpHttpServer(new BotManager());
    // Exercise the actual registry; constructing the HTTP wrapper alone does not register tools.
    const server = (http as unknown as { createMcpServer(): McpServer }).createMcpServer();
    await connected(server, async client => {
      const names = (await client.listTools()).tools.map(tool => tool.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(expect.arrayContaining(['bot_disconnect', 'lookup_registry', 'find_blocks', 'observe', 'get_recipe', 'send_chat', 'gather_materials', 'craft_items', 'smelt_items', 'combat', 'build', 'reposition', 'explore', 'escape_hole', 'interact', 'screenshot']));
      for (const name of ['lookup_registry', 'find_blocks', 'observe']) {
        const args = name === 'lookup_registry' ? { kind: 'block', query: 'stone' } : name === 'find_blocks' ? { block_name: 'stone' } : {};
        expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
      }
    });
  });

  it('returns bounded registry facts, coordinates and recipe quantities without executing actions', async () => {
    const craft = vi.fn();
    const collect = vi.fn();
    const recipe = { requiresTable: false, result: { id: 2, count: 4 }, delta: [{ id: 1, count: -1 }, { id: 2, count: 4 }] };
    const bot = {
      entity: { position: new Vec3(0, 64, 0) }, inventory: { items: () => [{ name: 'oak_planks', count: 2 }] },
      registry: { itemsByName: { oak_log: { id: 1, name: 'oak_log' }, oak_planks: { id: 2, name: 'oak_planks' } },
        items: { 1: { name: 'oak_log' }, 2: { name: 'oak_planks' } }, entitiesByName: {},
        blocksByName: { stone: { id: 7, name: 'stone', hardness: 1.5, diggable: true, drops: [8], harvestTools: { 1: true } } } },
      findBlocks: vi.fn(() => [new Vec3(3, 64, 0)]), recipesAll: () => [recipe], craft, collectBlock: { collect },
    } as unknown as Bot;
    const manager = new BotManager(); manager.setBot(bot);
    const server = new McpServer({ name: 'discovery', version: '1' });
    registerDiscoveryTools(server, manager); registerRecipeLookupTool(server, manager);
    await connected(server, async client => {
      const lookup = await client.callTool({ name: 'lookup_registry', arguments: { kind: 'block', query: 'stone', limit: 1 } });
      const facts = JSON.parse((lookup.content as Array<{ text: string }>)[0].text);
      expect(facts).toMatchObject({ totalMatches: 1, block: { hardness: 1.5, drops: [8], harvestTools: [{ id: 1, name: 'oak_log' }] } });
      const find = await client.callTool({ name: 'find_blocks', arguments: { block_name: 'stone' } });
      expect(JSON.parse((find.content as Array<{ text: string }>)[0].text).blocks).toEqual([{ position: { x: 3, y: 64, z: 0 }, distance: 3 }]);
      const plan = await client.callTool({ name: 'get_recipe', arguments: { item_name: 'oak_planks', amount: 6 } });
      expect(JSON.parse((plan.content as Array<{ text: string }>)[0].text)).toMatchObject({ craftsNeeded: 1, outputPerCraft: 4, missingIngredients: [{ itemName: 'oak_log', missing: 1 }] });
      expect((await client.callTool({ name: 'find_blocks', arguments: { block_name: 'stone', count: 999 } })).isError).toBe(true);
      expect((await client.callTool({ name: 'lookup_registry', arguments: { kind: 'item', query: 'oak', limit: 0 } })).isError).toBe(true);
      expect(craft).not.toHaveBeenCalled(); expect(collect).not.toHaveBeenCalled();
    });
  });
});
