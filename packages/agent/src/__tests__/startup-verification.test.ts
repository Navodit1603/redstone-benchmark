import { beforeEach, describe, expect, it, vi } from 'vitest';
import { McpClient, dataResult, errorResult, loadConfig } from '@yearn-for-mines/shared';
import { checkAgentStartup } from '../startup.js';

vi.mock('dotenv', () => ({ default: { config: () => ({ parsed: {} }) } }));
const tools = ['bot_connect', 'bot_disconnect', 'bot_status', 'get_creative_item', 'get_inventory', 'equip_item', 'walk_to', 'look_at', 'place_block', 'inspect_block', 'remove_block'];
const config = () => {
  const base = loadConfig();
  return { ...base, agent: { ...base.agent, knowledgeFile: '', memoryMode: 'off' as const, memoryRequired: false },
    llm: { ...base.llm, inferenceMode: 'cloud' as const, model: 'gemma4:31b-cloud', baseUrl: 'http://localhost:11434/v1' },
    minecraft: { ...base.minecraft, username: 'TestBot' }, mcpServer: { ...base.mcpServer, toolProfile: 'redstone' as const } };
};
const status = () => ({ connected: true, username: 'TestBot', position: { x: 1, y: -60, z: 1 }, gameMode: 'creative' });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(McpClient.prototype, 'connectToUrl').mockResolvedValue();
  vi.spyOn(McpClient.prototype, 'disconnect').mockResolvedValue();
  vi.spyOn(McpClient.prototype, 'listTools').mockResolvedValue(tools.map(name => ({ name, description: name })));
  vi.spyOn(McpClient.prototype, 'callTool').mockImplementation(async name => dataResult(name === 'bot_status' ? status() : name === 'mempalace_status' ? { total_drawers: 0 } : { connected: true, alreadyConnected: true }));
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }));
});

describe('actual agent startup checks', () => {
  it('verifies tools, bot state and cloud access without starting an agent goal', async () => {
    const log = vi.fn();
    const result = await checkAgentStartup(config(), { log, attempts: 1 });
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'Agent MCP connection: passed', 'Agent tool access: passed', 'Minecraft bot connection: passed',
      'Minecraft bot status: passed', 'Remote Gemma4 configuration: passed', 'Remote Gemma4 connection: passed',
    ]);
    expect(result.results.every(check => check.passed)).toBe(true);
    const request = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    expect(request).toMatchObject({ model: 'gemma4:31b-cloud', max_tokens: 8, reasoning_effort: 'none' });
    expect(vi.mocked(McpClient.prototype.callTool).mock.calls.map(([name]) => name)).toEqual(['bot_connect', 'bot_status']);
  });

  it('refuses local inference and does not contact a model endpoint', async () => {
    const settings = config(); settings.llm.model = 'gemma4:12b';
    await expect(checkAgentStartup(settings, { log: vi.fn(), attempts: 1 })).rejects.toThrow('Remote Gemma4 configuration');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('releases the dashboard startup bot and keeps MCP available for a later goal', async () => {
    vi.mocked(McpClient.prototype.callTool).mockImplementation(async name => dataResult(name === 'bot_status' ? status() : { connected: true }));
    const result = await checkAgentStartup(config(), { log: vi.fn(), attempts: 1, keepBotConnected: false });
    expect(vi.mocked(McpClient.prototype.callTool).mock.calls.map(([name]) => name)).toEqual(['bot_connect', 'bot_status', 'bot_disconnect']);
    expect(result.botCreated).toBe(false);
    expect(result.results.at(-1)).toMatchObject({ name: 'Minecraft startup bot cleanup', passed: true });
    expect(McpClient.prototype.disconnect).not.toHaveBeenCalled();
  });

  it('preserves a bot that was already connected when dashboard startup began', async () => {
    await checkAgentStartup(config(), { log: vi.fn(), attempts: 1, keepBotConnected: false });
    expect(vi.mocked(McpClient.prototype.callTool).mock.calls.some(([name]) => name === 'bot_disconnect')).toBe(false);
  });

  it('fails startup when its temporary bot cannot be released', async () => {
    vi.mocked(McpClient.prototype.callTool).mockImplementation(async name => name === 'bot_disconnect' ? errorResult('Disconnect failed') : dataResult(name === 'bot_status' ? status() : { connected: true }));
    await expect(checkAgentStartup(config(), { log: vi.fn(), attempts: 1, keepBotConnected: false })).rejects.toThrow('Minecraft startup bot cleanup');
    expect(McpClient.prototype.disconnect).toHaveBeenCalled();
  });

  it('probes the GPU tunnel without sending Ollama reasoning controls', async () => {
    const settings = config();
    const remote = { ...settings, llm: { ...settings.llm, inferenceMode: 'ssh-tunnel' as const,
      model: 'google/gemma-4-31B-it-qat-w4a16-ct', baseUrl: 'http://127.0.0.1:18000/v1' } };
    await checkAgentStartup(remote, { log: vi.fn(), attempts: 1 });
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('http://127.0.0.1:18000/v1/chat/completions');
    const request = JSON.parse(options!.body as string);
    expect(request).toMatchObject({ model: remote.llm.model, chat_template_kwargs: { enable_thinking: false } });
    expect(request).not.toHaveProperty('reasoning_effort');
  });

  it('reports tunnel failure without trying a laptop fallback', async () => {
    const settings = config();
    vi.mocked(fetch).mockRejectedValue(new Error('Connection refused'));
    await expect(checkAgentStartup({ ...settings, llm: { ...settings.llm, inferenceMode: 'ssh-tunnel',
      model: 'google/gemma-4-31B-it-qat-w4a16-ct', baseUrl: 'http://127.0.0.1:18000/v1' } }, { log: vi.fn(), attempts: 1 }))
      .rejects.toThrow('Remote Gemma4 connection');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails cloud credit checks and releases only a newly created bot', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('{"error":"insufficient credits"}', { status: 402 }));
    vi.mocked(McpClient.prototype.callTool).mockImplementation(async name => dataResult(name === 'bot_status' ? status() : { connected: true }));
    const log = vi.fn();
    await expect(checkAgentStartup(config(), { log, attempts: 1 })).rejects.toThrow('Remote Gemma4 connection');
    expect(log).toHaveBeenCalledWith('Remote Gemma4 connection: failed');
    expect(log.mock.calls.some(([line]) => String(line).includes('402'))).toBe(true);
    expect(McpClient.prototype.callTool).toHaveBeenCalledWith('bot_disconnect', {}, { timeoutMs: 5000 });
    expect(McpClient.prototype.disconnect).toHaveBeenCalled();
  });

  it('does not disconnect a bot that was already connected when startup fails', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('offline', { status: 503 }));
    await expect(checkAgentStartup(config(), { log: vi.fn(), attempts: 1 })).rejects.toThrow('Remote Gemma4 connection');
    expect(vi.mocked(McpClient.prototype.callTool).mock.calls.some(([name]) => name === 'bot_disconnect')).toBe(false);
  });

  it.each(['malformed', 'disconnected', 'wrong mode', 'invalid position'])('fails a %s bot status', async kind => {
    vi.mocked(McpClient.prototype.callTool).mockImplementation(async name => {
      if (name !== 'bot_status') return dataResult({ connected: true, alreadyConnected: true });
      if (kind === 'malformed') return { content: [{ type: 'text', text: 'not JSON' }], isError: false };
      return dataResult({ ...status(), ...(kind === 'disconnected' ? { connected: false } : kind === 'wrong mode' ? { gameMode: 'survival' } : { position: { x: '1', y: 0, z: 0 } }) });
    });
    await expect(checkAgentStartup(config(), { log: vi.fn(), attempts: 1 })).rejects.toThrow('Minecraft bot status');
  });

  it('detects missing tools and an MCP connection failure', async () => {
    vi.mocked(McpClient.prototype.listTools).mockResolvedValue([]);
    await expect(checkAgentStartup(config(), { log: vi.fn(), attempts: 1 })).rejects.toThrow('Agent tool access');
    vi.mocked(McpClient.prototype.connectToUrl).mockRejectedValue(new Error('Connection refused'));
    await expect(checkAgentStartup(config(), { log: vi.fn(), attempts: 1 })).rejects.toThrow('Agent MCP connection');
  });

  it('reports optional memory failure and continues, but fails when memory is required', async () => {
    const settings = config();
    const memory = { ...settings, agent: { ...settings.agent, memoryMode: 'read-write' as const }, mempalace: { url: 'http://localhost:8081/mcp' } };
    vi.mocked(McpClient.prototype.callTool).mockImplementation(async name => name === 'mempalace_status' ? errorResult('memory unavailable') : dataResult(name === 'bot_status' ? status() : { connected: true, alreadyConnected: true }));
    const result = await checkAgentStartup(memory, { log: vi.fn(), attempts: 1 });
    expect(result.memoryClient).toBeUndefined();
    expect(result.results.find(check => check.name === 'MemPalace connection')).toMatchObject({ passed: false, required: false });
    await expect(checkAgentStartup({ ...memory, agent: { ...memory.agent, memoryRequired: true } }, { log: vi.fn(), attempts: 1 })).rejects.toThrow('MemPalace connection');
  });

  it('rejects a missing knowledge file', async () => {
    const settings = config(); settings.agent.knowledgeFile = '/missing/startup-knowledge.md';
    await expect(checkAgentStartup(settings, { log: vi.fn(), attempts: 1 })).rejects.toThrow('Agent knowledge file');
  });
});
