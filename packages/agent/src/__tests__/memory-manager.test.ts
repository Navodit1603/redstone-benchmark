import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryManager, inferSkillRoom } from '../memory-manager.js';
import { McpClient } from '@yearn-for-mines/shared';

function mockToolResult(text: string, isError: boolean = false) {
  return {
    content: [{ type: 'text' as const, text }],
    isError,
  };
}

function createMockClient(): McpClient {
  return {
    isConnected: true,
    callTool: vi.fn().mockResolvedValue(mockToolResult('OK')),
    listTools: vi.fn().mockResolvedValue([]),
    connect: vi.fn(),
    disconnect: vi.fn(),
    readResource: vi.fn(),
  } as unknown as McpClient;
}

describe('MemoryManager', () => {
  let client: McpClient;
  let manager: MemoryManager;

  beforeEach(() => {
    vi.clearAllMocks();
    client = createMockClient();
    manager = new MemoryManager(client);
  });

  describe('initialization', () => {
    it('should report connected when client is connected', () => {
      expect(manager.isConnected).toBe(true);
    });

    it('should return the underlying client', () => {
      expect(manager.getClient()).toBe(client);
    });
  });

  describe('wing/room initialization', () => {
    it('does not call unsupported taxonomy creation tools', async () => {
      await manager.initialize();
      expect(client.callTool).not.toHaveBeenCalled();
    });

    it('should skip initialization if already done', async () => {
      await manager.initialize();
      const callCount1 = (client.callTool as ReturnType<typeof vi.fn>).mock.calls.length;

      await manager.initialize();
      const callCount2 = (client.callTool as ReturnType<typeof vi.fn>).mock.calls.length;

      expect(callCount2).toBe(callCount1);
    });

    it('should handle initialization failure gracefully', async () => {
      (client.callTool as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Failed'));
      await expect(manager.initialize()).resolves.toBeUndefined();
    });
  });

  describe('skill storage', () => {
    it('should store a skill as a drawer', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(mockToolResult('Drawer added')); // add_drawer

      const result = await manager.storeHeuristic('gather wood', {preConditions: '', strategySteps: '', postConditions: ''}, 'wood-gathering');

      expect(result).toBe(true);
    });

    it('delegates content deduplication to MemPalace without suppressing matching goals', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(mockToolResult('{"success":true,"reason":"already_exists"}'));

      const result = await manager.storeHeuristic('gather wood', {preConditions: '', strategySteps: '', postConditions: ''}, 'wood-gathering');
      expect(result).toBe(true);
      expect(client.callTool).toHaveBeenCalledTimes(1);
    });

    it('should handle storage failure', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockRejectedValueOnce(new Error('Storage failed'));

      const result = await manager.storeHeuristic('test', {preConditions: '', strategySteps: '', postConditions: ''}, 'survival');
      expect(result).toBe(false);
    });

    it('can store a better strategy for the same goal', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockResolvedValue(mockToolResult('Drawer added'));

      const result = await manager.storeHeuristic('test skill', {preConditions: '', strategySteps: '', postConditions: ''}, 'survival');
      expect(result).toBe(true);
      expect(await manager.storeHeuristic('test skill', { preConditions: '', strategySteps: 'improved', postConditions: '' }, 'survival')).toBe(true);
      expect(client.callTool).toHaveBeenCalledTimes(2);
    });
  });

  describe('skill retrieval', () => {
    it('should search MemPalace for relevant skills', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(mockToolResult('Found: gather wood skill'));

      const result = await manager.retrieveSkills('gather wood');
      expect(result).toContain('gather wood');
    });

    it('should return undefined on failure', async () => {
      (client.callTool as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Failed'));

      const result = await manager.retrieveSkills('test');
      expect(result).toBeUndefined();
    });

    it('should return undefined for empty results', async () => {
      (client.callTool as ReturnType<typeof vi.fn>).mockResolvedValueOnce(mockToolResult(''));

      const result = await manager.retrieveSkills('test');
      expect(result).toBeUndefined();
    });
  });

  describe('knowledge graph', () => {
    it('should add facts to the KG', async () => {
      const result = await manager.addFact('stone', 'dug_with', 'pickaxe', 'blocks');
      expect(result).toBe(true);
    });

    it('should query facts from the KG', async () => {
      (client.callTool as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(mockToolResult('stone: dug_with pickaxe'));

      const result = await manager.queryFacts('stone');
      expect(result).toContain('pickaxe');
    });

    it('should invalidate outdated facts', async () => {
      const result = await manager.invalidateFact('stone', 'dug_with', 'hand');
      expect(result).toBe(true);
      expect(client.callTool).toHaveBeenCalledWith('mempalace_kg_invalidate', { subject: 'stone', predicate: 'dug_with', object: 'hand' }, expect.any(Object));
    });

    it('should handle KG failures gracefully', async () => {
      (client.callTool as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Failed'));

      expect(await manager.addFact('a', 'b', 'c', 'blocks')).toBe(false);
      expect(await manager.queryFacts()).toBeUndefined();
      expect(await manager.invalidateFact('x')).toBe(false);
    });
  });

  describe('diary entries', () => {
    it('should write failure descriptions', async () => {
      const result = await manager.writeFailure(
        'gather wood',
        'Tool not found',
        [{ id: '1', name: 'dig_block', args: {} }],
      );
      expect(result).toBe(true);
    });

    it('should write milestone records', async () => {
      const result = await manager.writeMilestone('gather wood', 'Collected 10 oak logs');
      expect(result).toBe(true);
    });

    it('should handle diary write failures', async () => {
      (client.callTool as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Failed'));
      expect(await manager.writeFailure('test', 'err', [])).toBe(false);
      expect(await manager.writeMilestone('test', 'details')).toBe(false);
    });
  });

});

describe('inferSkillRoom', () => {
  it('should infer wood-gathering for tree-related goals', () => {
    expect(inferSkillRoom('find a tree and gather wood')).toBe('wood-gathering');
    expect(inferSkillRoom('chop oak logs')).toBe('wood-gathering');
  });

  it('should infer crafting for craft-related goals', () => {
    expect(inferSkillRoom('craft a stone pickaxe')).toBe('crafting');
    expect(inferSkillRoom('make a crafting table')).toBe('crafting');
  });

  it('should infer mining for dig-related goals', () => {
    expect(inferSkillRoom('mine for diamonds')).toBe('mining');
    expect(inferSkillRoom('dig a tunnel')).toBe('mining');
  });

  it('should infer navigation for movement goals', () => {
    expect(inferSkillRoom('navigate to the village')).toBe('navigation');
    expect(inferSkillRoom('find a desert biome')).toBe('navigation');
  });

  it('should infer combat for fight-related goals', () => {
    expect(inferSkillRoom('fight a zombie')).toBe('combat');
    expect(inferSkillRoom('kill the skeleton')).toBe('combat');
  });

  it('should infer farming for plant-related goals', () => {
    expect(inferSkillRoom('farm wheat')).toBe('farming');
    expect(inferSkillRoom('plant seeds')).toBe('farming');
  });

  it('should default to survival', () => {
    expect(inferSkillRoom('survive the night')).toBe('survival');
    expect(inferSkillRoom('build a shelter')).toBe('survival');
  });
});
