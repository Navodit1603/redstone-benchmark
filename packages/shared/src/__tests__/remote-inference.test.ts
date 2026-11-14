import { describe, expect, it } from 'vitest';
import { assertRemoteGemma } from '../remote-inference.js';

const tunnel = { inferenceMode: 'ssh-tunnel' as const, model: 'google/gemma-4-31B-it-qat-w4a16-ct', baseUrl: 'http://127.0.0.1:18000/v1' };

describe('off-device Gemma configuration', () => {
  it('accepts an explicitly configured GPU tunnel and cloud Gemma', () => {
    expect(() => assertRemoteGemma(tunnel)).not.toThrow();
    expect(() => assertRemoteGemma({ inferenceMode: 'cloud', model: 'gemma4:31b-cloud', baseUrl: 'http://localhost:11434/v1' })).not.toThrow();
    expect(() => assertRemoteGemma({ inferenceMode: 'cloud', model: 'gemma4:31b', baseUrl: 'https://ollama.com/v1' })).not.toThrow();
  });

  it.each(['http://localhost:11434/v1', 'http://0.0.0.0:18000/v1', 'https://example.com:18000/v1'])('rejects %s as the SSH tunnel', baseUrl => {
    expect(() => assertRemoteGemma({ ...tunnel, baseUrl })).toThrow('loopback tunnel');
  });

  it('never infers SSH mode or accepts laptop model names', () => {
    expect(() => assertRemoteGemma({ ...tunnel, inferenceMode: 'cloud' })).toThrow('Laptop inference is disabled');
    expect(() => assertRemoteGemma({ inferenceMode: 'cloud', model: 'gemma4:12b', baseUrl: 'http://localhost:11434/v1' })).toThrow();
    expect(() => assertRemoteGemma({ ...tunnel, model: 'llama3:8b' })).toThrow('Gemma4 model ID');
  });
});
