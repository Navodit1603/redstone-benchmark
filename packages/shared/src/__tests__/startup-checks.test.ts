import { describe, expect, it, vi } from 'vitest';
import { StartupChecks } from '../startup-checks.js';

describe('startup terminal report', () => {
  it('prints the requested format and returns successful values', async () => {
    const log = vi.fn(); const checks = new StartupChecks(log);
    expect(await checks.check('Agent connection', () => 42)).toBe(42);
    expect(log).toHaveBeenCalledWith('Agent connection: passed');
    expect(() => checks.assertReady()).not.toThrow();
  });

  it('reports failures while allowing independent checks to finish', async () => {
    const log = vi.fn(); const checks = new StartupChecks(log);
    await checks.check('Docker health', () => { throw new Error('stopped\ncontainer'); });
    await checks.check('Cloud connection', async () => true);
    expect(log.mock.calls.map(([line]) => line)).toEqual(['Docker health: failed', '  stopped container', 'Cloud connection: passed']);
    expect(() => checks.assertReady()).toThrow('Docker health');
  });

  it('identifies optional failures without failing startup', async () => {
    const log = vi.fn(); const checks = new StartupChecks(log);
    await checks.check('Optional memory', async () => { throw new Error('offline'); }, false);
    expect(checks.results[0]).toMatchObject({ passed: false, required: false });
    expect(log).toHaveBeenCalledWith('  offline (optional; startup continues)');
    expect(() => checks.assertReady()).not.toThrow();
  });
});
