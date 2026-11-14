import { loadConfig } from '@yearn-for-mines/shared';
import { checkAgentStartup } from './startup.js';

async function main(): Promise<void> {
  const startup = await checkAgentStartup(loadConfig());
  try {
    if (startup.botCreated) await startup.mcClient.callTool('bot_disconnect', {}, { timeoutMs: 5000 });
  } finally {
    await Promise.allSettled([startup.mcClient.disconnect(), startup.memoryClient?.disconnect()]);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
