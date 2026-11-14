import { describe, expect, it } from 'vitest';
import { checkTestScope, verifyToolEffect, type ToolState, type ToolTrial } from '../testing/tool-verification.js';

const trial: ToolTrial = { item: 'redstone', block: 'redstone_wire', position: { x: 0, y: 64, z: 2 }, walkTarget: { x: -2, y: 64, z: 0 } };
const initial = (): ToolState => ({ position: { x: 0.5, y: 64, z: 0.5 }, yaw: 0, pitch: 0, eyeHeight: 1.62,
  inventory: [], heldItem: null, block: { name: 'air', properties: {} } });

describe('independent live-tool verification', () => {
  it('rejects a claimed placement when the world stays empty or contains the wrong block', () => {
    const before = initial();
    for (const block of [before.block, { name: 'stone', properties: {} }]) {
      expect(() => verifyToolEffect('place_block', {}, { placed: true, block: { name: 'redstone_wire' } }, before, { ...before, block }, trial)).toThrow('not actually placed');
    }
  });

  it('accepts the actual wire block rather than requiring an item/block name match', () => {
    const before = initial();
    const after = { ...before, block: { name: 'redstone_wire', properties: { power: '0' } } };
    expect(() => verifyToolEffect('place_block', {}, { placed: true, block: after.block }, before, after, trial)).not.toThrow();
  });

  it('rejects removal claims for unchanged blocks and initially empty space', () => {
    const empty = initial();
    const filled = { ...empty, block: { name: 'redstone_wire', properties: {} } };
    expect(() => verifyToolEffect('remove_block', {}, { removed: true }, filled, filled, trial)).toThrow();
    expect(() => verifyToolEffect('remove_block', {}, { removed: true }, empty, empty, trial)).toThrow();
    expect(() => verifyToolEffect('remove_block', {}, { removed: true }, filled, empty, trial)).not.toThrow();
  });

  it('requires real walking rather than a success flag or fabricated position', () => {
    const before = initial();
    expect(() => verifyToolEffect('walk_to', {}, { targetReached: true, position: trial.walkTarget }, before, before, trial)).toThrow('did not move');
    const after = { ...before, position: { x: -1.5, y: 64, z: 0.5 } };
    expect(() => verifyToolEffect('walk_to', {}, { position: after.position }, before, after, trial)).not.toThrow();
  });

  it('compares inspected properties with world state', () => {
    const state = { ...initial(), block: { name: 'redstone_wire', properties: { power: '0' } } };
    expect(() => verifyToolEffect('inspect_block', {}, { position: trial.position, name: 'redstone_wire', properties: { power: '15' } }, state, state, trial)).toThrow('Inspection differs');
  });

  it('requires the actual stack and actual held item for inventory mutations', () => {
    const before = initial();
    const data = { slot: 9, item: 'redstone', count: 1, heldItem: 'redstone' };
    expect(() => verifyToolEffect('get_creative_item', {}, data, before, before, trial)).toThrow();
    expect(() => verifyToolEffect('equip_item', {}, data, before, before, trial)).toThrow();
    const after = { ...before, heldItem: 'redstone', inventory: [{ slot: 9, name: 'redstone', count: 1 }] };
    expect(() => verifyToolEffect('get_creative_item', {}, data, before, after, trial)).not.toThrow();
    expect(() => verifyToolEffect('equip_item', {}, data, before, after, trial)).not.toThrow();
  });

  it('rejects fabricated inventory reads and turns in the wrong direction', () => {
    const before = initial();
    expect(() => verifyToolEffect('get_inventory', {}, { items: [{ slot: 9, name: 'redstone', count: 1 }], heldItem: null }, before, before, trial)).toThrow();
    expect(() => verifyToolEffect('look_at', { x: 0.5, y: 65.62, z: 2.5 }, { yaw: 0, pitch: 0 }, before, before, trial)).toThrow('orientation');
  });

  it('keeps LLM mutations inside the fixture and rejects empty-space removals', () => {
    const before = initial();
    expect(() => checkTestScope('remove_block', { position: { x: 0, y: 63, z: 2 } }, trial, before)).toThrow('test block position');
    expect(() => checkTestScope('remove_block', { position: trial.position }, trial, before)).toThrow('Only remove');
    expect(() => checkTestScope('get_creative_item', { item: 'redstone', count: 1, slot: 9 }, trial, before)).toThrow('empty slot');
    expect(() => checkTestScope('get_creative_item', { item: 'redstone' }, trial, before)).not.toThrow();
    expect(() => checkTestScope('bot_disconnect', {}, trial, before)).toThrow('outside');
    expect(() => checkTestScope('walk_to', { position: trial.walkTarget, distance: 3 }, trial, before)).toThrow('distance=0.5');
    expect(() => checkTestScope('place_block', { item: 'redstone', position: trial.position }, trial, before)).not.toThrow();
  });
});
