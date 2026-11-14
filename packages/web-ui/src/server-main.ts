import { loadConfig, registerShutdown, LlmClient, McpClient, StartupChecks } from '@yearn-for-mines/shared';
import { AgentLoop, checkAgentStartup } from '@yearn-for-mines/agent';
import { DashboardServer } from './server.js';

const config = loadConfig();
let memoryClient: McpClient | undefined;

async function main(): Promise<void> {
  const startup = await checkAgentStartup({ ...config, agent: { ...config.agent, mcMcpUrl: config.webUi.mcMcpUrl } }, { keepBotConnected: false });
  memoryClient = startup.memoryClient;
  const server = new DashboardServer({
    mcClient: startup.mcClient,
    port: config.webUi.port,
    mcMcpUrl: config.webUi.mcMcpUrl,
    createAgent: async (goal, client) => {
      if (!client.isConnected) await client.connectToUrl(config.webUi.mcMcpUrl);
      const result = await client.callTool('bot_connect', config.minecraft, { timeoutMs: 35000 });
      if (result.isError) throw new Error(JSON.stringify(result.content));
      if (config.agent.memoryMode !== 'off' && config.mempalace.url && !memoryClient?.isConnected) {
        memoryClient = new McpClient({ name: 'dashboard-memory', version: '1' });
        try { await memoryClient.connectToUrl(config.mempalace.url); }
        catch (error) { console.warn('[Dashboard] Memory unavailable:', String(error)); await memoryClient.disconnect().catch(() => {}); memoryClient = undefined; }
      }
      return new AgentLoop(client, new LlmClient(config.llm), { ...config.agent, memoryUrl: config.mempalace.url, goal, botConfig: config.minecraft }, memoryClient);
    },
  });

  const checks = new StartupChecks();
  await checks.check('Dashboard HTTP listener', () => server.start());
  try { checks.assertReady(); }
  catch (error) {
    await Promise.allSettled([server.stop(), memoryClient?.disconnect()]);
    throw error;
  }
  console.log(`[Dashboard] Running on port ${config.webUi.port}`);

  registerShutdown([
    async () => {
      console.log('[Dashboard] Shutting down...');
      await server.stop();
      await memoryClient?.disconnect();
    },
  ]);
}

main().catch(error => {
  console.error(`[Dashboard] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
