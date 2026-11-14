import { describe, expect, it } from 'vitest';
import { learnedSkill, saveSkillSchema } from '../learned-skills.js';
import { episode } from './memory-fixture.js';

const args = saveSkillSchema.parse({ name: 'Make a pickaxe', goal_items: { wooden_pickaxe: 1 } });

describe('learned skill evidence', () => {
  it('saves actual actions and checked conditions independently of the parent outcome', () => {
    const parent = episode({ outcome: 'failure', verification: 'none' });
    const skill = learnedSkill(parent, args, parent.initialState);
    expect(skill).toMatchObject({ outcome: 'success', verification: 'inventory', goal: args.name, actions: parent.actions });
    expect(skill.id).not.toBe(parent.id);
    expect(skill.actions).not.toBe(parent.actions);
    expect(parent.outcome).toBe('failure');
  });

  it('rejects unmet, disconnected, and already-satisfied postconditions', () => {
    const parent = episode();
    expect(() => learnedSkill({ ...parent, finalState: parent.initialState }, args, parent.initialState)).toThrow('not satisfied');
    expect(() => learnedSkill({ ...parent, finalState: '{"connected":false,"inventory":[{"name":"wooden_pickaxe","count":1}]}' }, args, parent.initialState)).toThrow('not satisfied');
    expect(() => learnedSkill(parent, args, parent.finalState)).toThrow('already satisfied');
  });

  it('rejects skipped, failed-only, and interrupted traces', () => {
    const query = episode();
    query.actions[0].name = 'get_recipe';
    expect(() => learnedSkill(query, args, query.initialState)).toThrow('No completed action');
    for (const status of ['skipped', 'failed', 'interrupted'] as const) {
      const parent = episode();
      parent.actions[0].status = status;
      expect(() => learnedSkill(parent, args, parent.initialState)).toThrow();
    }
  });

  it('retains failed experiments as counterexamples in a subsequently successful subtask', () => {
    const parent = episode();
    parent.actions.unshift({ ...parent.actions[0], id: 'failed', status: 'failed', result: 'Missing ingredients' });
    const skill = learnedSkill(parent, args, parent.initialState);
    expect(skill.actions.map(action => action.status)).toEqual(['failed', 'completed']);
  });

  it('rejects invented action plans and empty or invalid postconditions', () => {
    expect(saveSkillSchema.safeParse({ ...args, actions: [{ name: 'imagined' }] }).success).toBe(false);
    for (const goal_items of [{}, { dirt: 0 }, { dirt: -1 }, { dirt: 1.5 }]) {
      expect(saveSkillSchema.safeParse({ ...args, goal_items }).success).toBe(false);
    }
  });
});
