import { LlmClient, loadConfig, registerShutdown } from '@yearn-for-mines/shared';
import { AgentLoop } from './agent-loop.js';
import { checkAgentStartup } from './startup.js';

const config = loadConfig();

async function main(): Promise<void> {
  console.log('[Agent] Starting Yearn for Mines agent...');
  console.log(`[Agent] Goal: ${config.agent.goal}`);

  const { mcClient, memoryClient: mempalaceClient } = await checkAgentStartup(config);

  // Set up LLM client
  const llmClient = new LlmClient({
    baseUrl: config.llm.baseUrl,
    model: config.llm.model,
    visionModel: config.llm.visionModel,
    apiKey: config.llm.apiKey,
    maxTokens: config.llm.maxTokens,
    temperature: config.llm.temperature,
    timeoutMs: config.llm.timeoutMs,
  });
  console.log(`[Agent] LLM endpoint: ${config.llm.baseUrl} (model: ${config.llm.model})`);

  const abortController = new AbortController();

  // Create and run agent loop
  const loop = new AgentLoop(mcClient, llmClient, {
    ...config.agent,
    memoryUrl: config.mempalace.url,
    botConfig: config.minecraft,
    signal: abortController.signal,
  }, mempalaceClient);

  loop.setStepCallback((step) => {
    console.log(`[Agent] Step ${step.goalAchieved ? '✓' : '…'}: ${step.toolCalls.map(t => t.name).join(', ') || 'no tools'}`);
    if (step.toolResults.some(r => r.isError)) {
      for (const r of step.toolResults.filter(r => r.isError)) {
        console.warn(`[Agent]   Error in ${r.name}: ${r.result}`);
      }
    }
  });

  // Register graceful shutdown handler
  registerShutdown([
    () => {
      console.log('[Agent] Aborting loop...');
      abortController.abort();
      loop.stop();
    },
    async () => {
      console.log('[Agent] Disconnecting MCP clients...');
      await mcClient.disconnect();
      if (mempalaceClient) {
        await mempalaceClient.disconnect();
      }
    },
  ]);

  try {
    const steps = await loop.run();
    console.log(`[Agent] Completed in ${steps.length} steps (${loop.totalLlmCalls} LLM calls)`);
    console.log('[Agent] Metrics:', JSON.stringify(loop.metrics));

    const lastStep = steps[steps.length - 1];
    if (lastStep?.goalAchieved) {
      console.log('[Agent] Goal achieved!');
    } else {
      console.log('[Agent] Goal not achieved within iteration limit');
    }
  } catch (err) {
    console.error(`[Agent] Agent loop failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Cleanup (also runs on normal completion)
  await mcClient.disconnect();
  if (mempalaceClient) {
    await mempalaceClient.disconnect();
  }
  console.log('[Agent] Shutdown complete');
}

main().catch((err) => {
  console.error(`[Agent] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
