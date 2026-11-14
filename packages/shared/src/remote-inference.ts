import type { AppConfig } from './config.js';

/** Configuration opt-in, not proof of where an arbitrary API server computes. */
export function assertRemoteGemma(config: Pick<AppConfig['llm'], 'inferenceMode' | 'model' | 'baseUrl'>): void {
  const endpoint = new URL(config.baseUrl);
  if (config.inferenceMode === 'ssh-tunnel') {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) || endpoint.port !== '18000') {
      throw new Error('SSH inference requires the loopback tunnel endpoint http://127.0.0.1:18000/v1.');
    }
    if (!/^google\/gemma-4-/.test(config.model)) throw new Error('SSH inference requires a Gemma4 model ID served by the GPU machine.');
    return;
  }
  if (!/^gemma4(?::|$)/.test(config.model) || (!/(?:-cloud|:cloud)$/.test(config.model) && endpoint.hostname !== 'ollama.com')) {
    throw new Error('Use cloud Gemma4 or explicitly configure LLM_INFERENCE_MODE=ssh-tunnel. Laptop inference is disabled.');
  }
}
