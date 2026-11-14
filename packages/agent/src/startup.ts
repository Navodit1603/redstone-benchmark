import { readFile } from 'node:fs/promises';
import { McpClient, LlmClient, StartupChecks, assertRemoteGemma, delay, type AppConfig, type McpToolResult } from '@yearn-for-mines/shared';

export function startupData(result: McpToolResult): Record<string, unknown> {
  const text = result.content.filter(c => c.type === 'text').map(c => c.text).join('');
  if (result.isError) throw new Error(text || 'MCP tool returned an error');
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object from MCP');
  return data as Record<string, unknown>;
}

async function connect(url: string, attempts: number, label: string): Promise<McpClient> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const client = new McpClient({ name: `startup-${label}`, version: '1' });
    try {
      await client.connectToUrl(url, { timeoutMs: 3000 });
      return client;
    } catch (error) {
      lastError = error;
      await client.disconnect().catch(() => {});
      if (attempt + 1 < attempts) await delay(1000);
    }
  }
  throw lastError;
}

/** Real connectivity checks; never start an agent goal or load a local model. */
export async function checkAgentStartup(config: AppConfig, options: { log?: (line: string) => void; attempts?: number; keepBotConnected?: boolean } = {}) {
  const checks = new StartupChecks(options.log);
  let mcClient: McpClient | undefined;
  let memoryClient: McpClient | undefined;
  let botCreated = false;
  try {
    mcClient = await checks.check('Agent MCP connection', () => connect(config.agent.mcMcpUrl, options.attempts ?? 10, 'minecraft'));
    await checks.check('Agent tool access', async () => {
      if (!mcClient) throw new Error('Agent MCP connection is unavailable');
      const names = new Set((await mcClient.listTools()).map(tool => tool.name));
      const required = ['bot_connect', 'bot_disconnect', 'bot_status', ...(config.mcpServer.toolProfile === 'redstone'
        ? ['get_creative_item', 'get_inventory', 'equip_item', 'walk_to', 'look_at', 'place_block', 'inspect_block', 'remove_block'] : ['observe'])];
      const missing = required.filter(name => !names.has(name));
      if (missing.length) throw new Error(`Missing tools: ${missing.join(', ')}`);
    });
    await checks.check('Minecraft bot connection', async () => {
      if (!mcClient) throw new Error('Agent MCP connection is unavailable');
      const connected = startupData(await mcClient.callTool('bot_connect', config.minecraft, { timeoutMs: 35000 }));
      if (connected.connected !== true) throw new Error('Minecraft rejected the bot connection');
      botCreated = connected.alreadyConnected !== true;
    });
    await checks.check('Minecraft bot status', async () => {
      if (!mcClient) throw new Error('Agent MCP connection is unavailable');
      const status = startupData(await mcClient.callTool('bot_status', {}, { timeoutMs: 5000 }));
      const position = status.position as Record<string, unknown> | undefined;
      if (status.connected !== true || !position || !['x', 'y', 'z'].every(axis => typeof position[axis] === 'number' && Number.isFinite(position[axis]))) throw new Error('Bot is disconnected or has no valid world position');
      if (status.username !== config.minecraft.username) throw new Error(`Connected bot is ${status.username}; expected ${config.minecraft.username}`);
      if (config.mcpServer.toolProfile === 'redstone' && status.gameMode !== 'creative') throw new Error('Redstone tools require creative mode');
    });
    if (config.agent.knowledgeFile) await checks.check('Agent knowledge file', async () => {
      if (!(await readFile(config.agent.knowledgeFile!, 'utf8')).trim()) throw new Error('Knowledge file is empty');
    });
    if (config.agent.memoryMode !== 'off' && config.mempalace.url) {
      await checks.check('MemPalace connection', async () => {
        memoryClient = await connect(config.mempalace.url!, options.attempts ?? 3, 'memory');
        const data = startupData(await memoryClient.callTool('mempalace_status', {}, { timeoutMs: 10000 }));
        if (data.success === false || data.error) throw new Error(`MemPalace status failed: ${JSON.stringify(data)}`);
      }, config.agent.memoryRequired);
      if (!checks.results.at(-1)?.passed) {
        await memoryClient?.disconnect().catch(() => {});
        memoryClient = undefined;
      }
    } else if (config.agent.memoryRequired) {
      await checks.check('MemPalace connection', () => { throw new Error('Memory is required but disabled or no endpoint is configured'); });
    }
    const configured = await checks.check('Remote Gemma4 configuration', () => {
      assertRemoteGemma(config.llm);
      return true;
    });
    await checks.check('Remote Gemma4 connection', async () => {
      if (!configured) throw new Error('Remote model configuration failed; no inference request was sent');
      // A completion verifies actual inference, beyond the model-list endpoint.
      const controls = config.llm.inferenceMode === 'ssh-tunnel' ? { enableThinking: false } : { reasoningEffort: 'none' };
      const response = await new LlmClient({ ...config.llm, ...controls, maxTokens: 8, temperature: 0, timeoutMs: 15000 })
        .chat([{ role: 'user', content: 'Reply OK.' }], []);
      if (!Array.isArray(response.choices) || response.choices.length === 0) throw new Error('Remote endpoint returned no completion');
    });
    checks.assertReady();
    if (botCreated && options.keepBotConnected === false) {
      await checks.check('Minecraft startup bot cleanup', async () => {
        const result = await mcClient!.callTool('bot_disconnect', {}, { timeoutMs: 5000 });
        if (result.isError) throw new Error(result.content.filter(item => item.type === 'text').map(item => item.text).join('') || 'Could not disconnect startup bot');
      });
      checks.assertReady();
      botCreated = false;
    }
    return { mcClient: mcClient!, memoryClient, results: checks.results, botCreated };
  } catch (error) {
    if (botCreated && mcClient) await mcClient.callTool('bot_disconnect', {}, { timeoutMs: 5000 }).catch(() => {});
    await Promise.allSettled([mcClient?.disconnect(), memoryClient?.disconnect()]);
    throw error;
  }
}
