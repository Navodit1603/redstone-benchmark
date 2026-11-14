import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BotManager } from '../bot-manager.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerBuildTool } from '../tools/build.js';
import { registerCombatTool } from '../tools/combat.js';
import { registerCraftItemsTool } from '../tools/craft_items.js';
import { registerSmeltItemsTool } from '../tools/smelt_items.js';
import { registerGatherMaterialsTool } from '../tools/gather_materials.js';
import { registerInteractTool } from '../tools/interact.js';
import { registerExploreTool } from '../tools/explore.js';
import { registerRepositionTool } from '../tools/reposition.js';
import { buildObservation } from '../observation-builder.js';
import { formatObservation } from '../observation-formatter.js';
import { Vec3 } from 'vec3';

vi.mock('../observation-builder.js', () => ({
  buildObservation: vi.fn(),
}));

vi.mock('../observation-formatter.js', () => ({
  formatObservation: vi.fn(),
}));

vi.mock('mineflayer-pathfinder', () => { const plugin = {
  goals: {
    GoalXZ: class GoalXZ {
      constructor(public x: number, public z: number) {}
    },
    GoalFollow: class GoalFollow {
      constructor(..._args: any[]) {}
    },
    GoalNear: class GoalNear {
      constructor(..._args: any[]) {}
    },
    GoalGetToBlock: class GoalGetToBlock {
      constructor(..._args: any[]) {}
    },
    GoalLookAtBlock: class GoalLookAtBlock {
      constructor(..._args: any[]) {}
    },
  },
  Movements: class Movements {
    canDig = false;
    allow1by1towers = false;
    scafoldingBlocks: any[] = [];
    constructor(_bot: any) {}
  }
}; return { ...plugin, default: plugin }; });

describe('Macro Tools', () => {
  let server: McpServer;
  const toolHandlers: Record<string, (...args: any[]) => any> = {};
  let botManager: BotManager;
  let mockBot: any;

  beforeEach(() => {
    let smeltCompleted = false;
    const mockPosition = new Vec3(0, 0, 0);
    mockBot = {
      entity: { position: mockPosition, username: 'bot' },
      registry: {
        blocksByName: { dirt: { id: 1 }, crafting_table: { id: 2 }, furnace: { id: 6 } },
        foodsByName: { apple: { id: 11 } },
        itemsByName: {
          apple: { id: 11 },
          iron_pickaxe: { id: 3 },
          dirt: { id: 1 },
          crafting_table: { id: 2 },
          spruce_planks: { id: 4 },
          stick: { id: 5 },
          raw_iron: { id: 6 },
          coal: { id: 7 },
          iron_ingot: { id: 8 },
          furnace: { id: 9 },
          stone: { id: 10 },
        },
        items: {
          3: { name: 'iron_pickaxe', id: 3 },
          4: { name: 'spruce_planks', id: 4 },
          5: { name: 'stick', id: 5 },
          6: { name: 'raw_iron', id: 6 },
          7: { name: 'coal', id: 7 },
          8: { name: 'iron_ingot', id: 8 },
          9: { name: 'furnace', id: 9 },
          10: { name: 'stone', id: 10 },
        },
        entitiesByName: { zombie: { id: 1 } }
      },
      inventory: {
        items: vi.fn().mockImplementation(() => {
          const base = [
            { name: 'spruce_planks', type: 4, count: 6 },
            { name: 'stick', type: 5, count: 4 },
            { name: 'raw_iron', type: 6, count: 3 },
            { name: 'coal', type: 7, count: 1 },
          ];
          if (smeltCompleted) {
            base.push({ name: 'iron_ingot', type: 8, count: 1 });
          }
          return base;
        }),
      },
      entities: { 1: { name: 'zombie' } },
      blockAt: vi.fn().mockReturnValue({ name: 'stone' }),
      findBlocks: vi.fn().mockReturnValue([{ x: 1, y: 1, z: 1 }]),
      findBlock: vi.fn().mockReturnValue({ position: { x: 1, y: 1, z: 1 } }),
      equip: vi.fn().mockResolvedValue(true),
      placeBlock: vi.fn().mockResolvedValue(true),
      recipesAll: vi.fn().mockReturnValue([{
        requiresTable: true,
        inShape: [[4, 4, 0], [5, 5, 0], [5, 0, 0]],
        delta: [
          { id: 4, count: -3 },
          { id: 5, count: -2 },
          { id: 3, count: 1 }
        ],
        result: { id: 3, count: 1 }
      }]),
      craft: vi.fn().mockResolvedValue(true),
      attack: vi.fn(),
      pathfinder: { 
        goto: vi.fn().mockResolvedValue(true), 
        setMovements: vi.fn(),
        setGoal: vi.fn()
      },
      collectBlock: { collect: vi.fn().mockResolvedValue(true) },
      consume: vi.fn().mockResolvedValue(true),
      sleep: vi.fn().mockResolvedValue(true),
      lookAt: vi.fn().mockResolvedValue(true),
      activateBlock: vi.fn().mockResolvedValue(true),
      currentWindow: null,
      closeWindow: vi.fn().mockResolvedValue(true),
      openFurnace: vi.fn().mockResolvedValue({
        inputItem: vi.fn().mockReturnValue(null),
        fuelItem: vi.fn().mockReturnValue(null),
        putInput: vi.fn().mockResolvedValue(true),
        putFuel: vi.fn().mockResolvedValue(true),
        outputItem: vi.fn().mockReturnValue({ name: 'iron_ingot', count: 1 }),
        takeOutput: vi.fn().mockImplementation(async () => {
          smeltCompleted = true;
          return true;
        }),
        close: vi.fn(),
      }),
      on: vi.fn(),
      once: vi.fn(),
      removeListener: vi.fn(),
    };

    botManager = new BotManager(() => mockBot);
    botManager.setBot(mockBot);

    server = new McpServer({ name: 'test', version: '1' });
    
    const originalTool = (server.registerTool ? server.registerTool.bind(server) : server.tool.bind(server)) as any;
    (server as any).registerTool = (...args: any[]) => {
        const name = args[0];
        const callback = args[args.length - 1];
        toolHandlers[name] = callback;
        return originalTool(...args);
    };

    registerBuildTool(server, botManager);
    registerCombatTool(server, botManager);
    registerCraftItemsTool(server, botManager);
    registerSmeltItemsTool(server, botManager);
    registerGatherMaterialsTool(server, botManager);
    registerInteractTool(server, botManager);
    registerRepositionTool(server, botManager);
    registerExploreTool(server, botManager);
    
    vi.mocked(buildObservation).mockImplementation((_bot, msg) => msg as any);
    vi.mocked(formatObservation).mockImplementation((obs) => obs as any);
  });

  const callTool = async (name: string, args: any) => {
    const handler = toolHandlers[name];
    if (!handler) throw new Error(`Tool ${name} not found. Keys: ${Object.keys(toolHandlers).join(',')}`);
    return await handler(args, { signal: new AbortController().signal, server: server.server, request: {} as any, context: {} as any });
  };

  it('build tool success', async () => {
    let placed = false;
    mockBot.inventory.items.mockReturnValue([{ name: 'dirt', count: 1 }]);
    mockBot.blockAt.mockImplementation((pos: Vec3) => pos.y === -1 ? { name: 'stone', boundingBox: 'block', position: pos } : { name: placed ? 'dirt' : 'air', boundingBox: 'empty', position: pos });
    mockBot.placeBlock.mockImplementation(async () => { placed = true; });
    const res = await callTool('build', { blockType: 'dirt', targetPos: { x: 0, y: 0, z: 0 } });
    expect(res.isError).toBeFalsy();
    expect(mockBot.equip).toHaveBeenCalled();
    expect(mockBot.placeBlock).toHaveBeenCalled();
  });

  it('combat tool success', async () => {
    mockBot.entities = { '1': { id: 1, name: 'zombie', type: 'mob', height: 1.8, position: new Vec3(1, 1, 1) } };
    mockBot.attack.mockImplementation(() => { mockBot.entities['1'].health = 0; });
    const res = await callTool('combat', { target: 'zombie', retreat_health: 6 });
    expect(res.isError).toBeFalsy();
    expect(mockBot.attack).toHaveBeenCalled();
  });

  it('treats a despawn as unconfirmed combat, not a kill', async () => {
    mockBot.entities = { '1': { id: 1, name: 'zombie', height: 1.8, isValid: false, position: new Vec3(1, 1, 1) } };
    const result = await callTool('combat', { target: 'zombie', retreat_health: 6 });
    expect(result.isError).toBe(true);
    expect(mockBot.attack).not.toHaveBeenCalled();
  });

  it('does not silently enable terrain modification when navigation fails', async () => {
    mockBot.pathfinder.goto.mockRejectedValue(new Error('No path'));
    const result = await callTool('reposition', { target: '1,2,3', isCoordinate: true, distance: 2, allowTerrainManipulation: false });
    expect(result.isError).toBe(true);
    expect(mockBot.pathfinder.goto).toHaveBeenCalledTimes(1);
    const movement = mockBot.pathfinder.setMovements.mock.calls[0][0];
    expect(movement).toMatchObject({ canDig: false, allow1by1towers: false, scafoldingBlocks: [] });
  });

  it('rejects malformed coordinates before invoking pathfinder', async () => {
    for (const target of ['1,2', '1,,3', '1abc,2,3', 'Infinity,2,3']) {
      const result = await callTool('reposition', { target, isCoordinate: true, distance: 2, allowTerrainManipulation: false });
      expect(result.isError).toBe(true);
    }
    expect(mockBot.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('can attach a placed block to a side face without ground below', async () => {
    let placed = false;
    mockBot.inventory.items.mockReturnValue([{ name: 'dirt', count: 1 }]);
    mockBot.blockAt.mockImplementation((pos: Vec3) => pos.x === -1
      ? { name: 'stone', boundingBox: 'block', position: pos }
      : { name: placed && pos.x === 0 && pos.y === 0 && pos.z === 0 ? 'dirt' : 'air', position: pos });
    mockBot.placeBlock.mockImplementation(async () => { placed = true; });
    const result = await callTool('build', { blockType: 'dirt', targetPos: { x: 0, y: 0, z: 0 } });
    expect(result.isError).toBe(false);
    expect(mockBot.placeBlock.mock.calls[0][1]).toEqual(new Vec3(1, 0, 0));
  });

  it('does not claim placement success when the server leaves the target unchanged', async () => {
    mockBot.inventory.items.mockReturnValue([{ name: 'dirt', count: 1 }]);
    mockBot.blockAt.mockImplementation((pos: Vec3) => pos.y === -1
      ? { name: 'stone', boundingBox: 'block', position: pos }
      : { name: 'air', position: pos });
    const result = await callTool('build', { blockType: 'dirt', targetPos: { x: 0, y: 0, z: 0 } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('did not confirm');
  });

  it('reports partial exploration using a snapshot of the starting position', async () => {
    mockBot.pathfinder.goto.mockImplementation(async () => {
      mockBot.entity.position.x += 2;
      throw new Error('Obstructed');
    });
    const result = await callTool('explore', { distance: 20 });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ status: 'partial', distanceMoved: 2, targetReached: false });
    const movement = mockBot.pathfinder.setMovements.mock.calls[0][0];
    expect(movement).toMatchObject({ canDig: false, allow1by1towers: false, scafoldingBlocks: [] });
  });

  it('only completes exploration at the chosen horizontal target', async () => {
    mockBot.pathfinder.goto.mockImplementation(async (goal: { x: number; z: number }) => {
      mockBot.entity.position = new Vec3(goal.x + 0.5, 0, goal.z + 0.5);
    });
    const result = await callTool('explore', { distance: 20 });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0].text).targetReached).toBe(true);
  });

  it('rejects stale utility-block observations instead of using another block as a table or furnace', async () => {
    mockBot.blockAt.mockReturnValue({ name: 'stone', type: 10, position: new Vec3(1, 1, 1) });
    const craft = await callTool('craft_items', { recipe: 'iron_pickaxe', amount: 1 });
    const smelt = await callTool('smelt_items', { output_item: 'iron_ingot', amount: 1 });
    expect(craft.isError).toBe(true); expect(smelt.isError).toBe(true);
    expect(mockBot.craft).not.toHaveBeenCalled(); expect(mockBot.openFurnace).not.toHaveBeenCalled();
  });

  it('craft items success', async () => {
    mockBot.blockAt.mockReturnValue({ name: 'crafting_table', type: 2, position: new Vec3(1, 1, 1) });
    mockBot.craft.mockImplementation(async () => {
      mockBot.inventory.items.mockReturnValue([{ name: 'iron_pickaxe', type: 3, count: 1 }]);
    });
    const res = await callTool('craft_items', { recipe: 'iron_pickaxe', amount: 1 });
    expect(res.isError).toBeFalsy();
    expect(mockBot.craft).toHaveBeenCalled();
  });

  it('gather materials success', async () => {
    const position = { x: 1, y: 0, z: 0, offset: () => position, toString: () => '1,0,0' };
    mockBot.blockAt.mockReturnValue({ type: 1, name: 'dirt', position });
    mockBot.collectBlock.collect.mockImplementation(async () => {
      mockBot.inventory.items.mockReturnValue([{ name: 'dirt', type: 1, count: 1 }]);
    });
    const res = await callTool('gather_materials', { type: 'dirt', amount: 1 });
    expect(res.isError).toBeFalsy();
    expect(mockBot.collectBlock.collect).toHaveBeenCalled();
  }, 15000);

  it('smelt items success', async () => {
    mockBot.blockAt.mockReturnValue({ name: 'furnace', type: 6, position: new Vec3(1, 1, 1) });
    const res = await callTool('smelt_items', { output_item: 'iron_ingot', amount: 1 });
    expect(res.isError).toBeFalsy();
    expect(mockBot.openFurnace).toHaveBeenCalled();
  });

  it('recovers completed output from a reused furnace without new input or fuel', async () => {
    mockBot.blockAt.mockReturnValue({ name: 'furnace', type: 6, position: new Vec3(1, 1, 1) });
    mockBot.inventory.items.mockReturnValue([]);
    const furnace = await mockBot.openFurnace();
    furnace.takeOutput.mockImplementation(async () => {
      mockBot.inventory.items.mockReturnValue([{ name: 'iron_ingot', type: 8, count: 1 }]);
    });
    const result = await callTool('smelt_items', { output_item: 'iron_ingot', amount: 1 });
    expect(result.isError).toBe(false);
    expect(furnace.putInput).not.toHaveBeenCalled();
    expect(furnace.putFuel).not.toHaveBeenCalled();
    expect(furnace.close).toHaveBeenCalled();
  });

  it('interact eat success', async () => {
    mockBot.inventory.items.mockReturnValue([{ name: 'apple', type: 11, count: 1 }]);
    const res = await callTool('interact', { action: 'eat', target: 'apple' });
    expect(res.isError).toBeFalsy();
    expect(mockBot.consume).toHaveBeenCalled();
  });

  it('reposition success', async () => {
    mockBot.entities = { '1': { id: 1, name: 'zombie', type: 'mob', height: 1.8, position: new Vec3(1, 1, 1) } };
    const res = await callTool('reposition', { target: 'zombie', isCoordinate: false, distance: 2 });
    if (res.isError === false && !mockBot.pathfinder.goto.mock.calls.length) {
      console.log(res);
    }
    expect(res.isError).toBeFalsy();
    expect(mockBot.pathfinder.goto).toHaveBeenCalled();
  });

  it('reposition with allowTerrainManipulation success', async () => {
    mockBot.entities = { '1': { id: 1, name: 'zombie', type: 'mob', height: 1.8, position: new Vec3(1, 1, 1) } };
    // Provide a mocked bot that has scaffolding blocks in inventory
    mockBot.inventory.items = vi.fn().mockReturnValue([{ name: 'dirt', type: 1, count: 1 }]);
    mockBot.registry.itemsByName = { dirt: { id: 1 }, stone: { id: 2 } };
    mockBot.pathfinder.movements = { scafoldingBlocks: [2] }; // stone is scaffolding, inventory has dirt. Wait, inventory should have stone to pass.
    mockBot.inventory.items = vi.fn().mockReturnValue([{ name: 'stone', type: 2, count: 1 }]);
    const res = await callTool('reposition', { target: 'zombie', isCoordinate: false, distance: 2, allowTerrainManipulation: true });
    expect(res.isError).toBeFalsy();
    expect(mockBot.pathfinder.goto).toHaveBeenCalled();
  });

  it('reposition with allowTerrainManipulation fails with hint if pathfinding fails and missing blocks', async () => {
    mockBot.entities = { '1': { id: 1, name: 'zombie', type: 'mob', height: 1.8, position: new Vec3(1, 1, 1) } };
    mockBot.pathfinder.goto.mockRejectedValueOnce(new Error('Cannot find path'));
    // Inventory lacks scaffolding blocks
    mockBot.inventory.items = vi.fn().mockReturnValue([{ name: 'diamond', type: 99, count: 1 }]);
    mockBot.pathfinder.movements = { scafoldingBlocks: [1, 2] }; 
    const res = await callTool('reposition', { target: 'zombie', isCoordinate: false, distance: 2, allowTerrainManipulation: true });
    
    expect(res.isError).toBe(true);
  });

  it('gather materials handles unknown block type with suggestion', async () => {
    // Current registry in mock has 'dirt' and 'crafting_table'
    const res = await callTool('gather_materials', { type: 'drt', amount: 1 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Unknown block type: 'drt'");
    expect(res.content[0].text).toContain("Did you mean: 'dirt'");
  });

  it('craft items handles unknown item type with suggestion', async () => {
    const res = await callTool('craft_items', { recipe: 'iron_pikaxe', amount: 1 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Unknown item 'iron_pikaxe'");
    expect(res.content[0].text).toContain("Did you mean: 'iron_pickaxe'");
  });

  it('rejects inedible inventory items before attempting consumption', async () => {
    mockBot.inventory.items.mockReturnValue([{ name: 'dirt', type: 1, count: 1 }]);
    const result = await callTool('interact', { action: 'eat', target: 'dirt' });
    expect(result.isError).toBe(true);
    expect(mockBot.consume).not.toHaveBeenCalled();
  });

  it('interact eat handles unknown item with suggestion', async () => {
    const res = await callTool('interact', { action: 'eat', target: 'iron_pikaxe' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Unknown item 'iron_pikaxe'");
    expect(res.content[0].text).toContain("Did you mean: 'iron_pickaxe'");
  });

  it('interact sleep handles unknown block with suggestion', async () => {
    const res = await callTool('interact', { action: 'sleep', target: 'drt' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Unknown block 'drt'");
    expect(res.content[0].text).toContain("Did you mean: 'dirt'");
  });

  it('reposition handles unknown target with suggestion', async () => {
    const res = await callTool('reposition', { target: 'drt', isCoordinate: false, distance: 2 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Could not find block or entity 'drt' nearby");
    expect(res.content[0].text).toContain("Did you mean: 'dirt'");
  });
});
