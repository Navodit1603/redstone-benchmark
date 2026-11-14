import { loadConfig, registerShutdown, StartupChecks } from '@yearn-for-mines/shared';
import { BotManager } from './bot-manager.js';
import { McpHttpServer } from './http-transport.js';

const config = loadConfig();

const botManager = new BotManager(undefined, config.minecraft);
const server = new McpHttpServer(botManager, {
  port: config.mcpServer.port,
  toolProfile: config.mcpServer.toolProfile,
  host: config.mcpServer.host,
  serverName: 'yearn-for-mines-mcp',
  serverVersion: '0.1.0',
});

const checks = new StartupChecks();
checks.check('MCP HTTP listener', () => server.start()).then(() => checks.assertReady()).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

// Graceful shutdown
registerShutdown([
  async () => {
    console.log('[MC MCP Server] Shutting down...');
    await server.stop();
    if (botManager.isConnected) {
      botManager.disconnect();
    }
  },
]);
