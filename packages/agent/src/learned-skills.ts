import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { inventoryGoalMet } from './context.js';
import type { EpisodeMemory } from './experience.js';

export const saveSkillSchema = z.object({
  name: z.string().trim().min(1).max(200),
  goal_items: z.record(z.number().int().positive().max(4096))
    .refine(items => Object.keys(items).length > 0 && Object.keys(items).length <= 32, 'Supply 1–32 inventory postconditions'),
  from_action: z.number().int().nonnegative().default(0),
  summary: z.string().max(2000).optional(),
}).strict();

/** Promote observed subtask evidence, never model-authored actions, into a reusable memory. */
export function learnedSkill(parent: EpisodeMemory, args: z.infer<typeof saveSkillSchema>, initialState: string): EpisodeMemory {
  const actions = parent.actions.slice(args.from_action);
  if (!actions.some(action => action.status === 'completed' && !['lookup_registry', 'find_blocks', 'get_recipe', 'send_chat', 'screenshot', 'observe', 'bot_status'].includes(action.name))) throw new Error('No completed action evidence in this range.');
  if (actions.some(action => action.status === 'interrupted')) throw new Error('Interrupted actions must settle before saving a skill.');
  if (!inventoryGoalMet(parent.finalState, args.goal_items)) throw new Error('Skill postconditions are not satisfied by current inventory.');
  if (inventoryGoalMet(initialState, args.goal_items)) throw new Error('Postconditions were already satisfied before these actions; no new skill demonstrated.');
  return {
    ...parent, id: randomUUID(), goal: args.name, goalItems: args.goal_items,
    outcome: 'success', verification: 'inventory', reason: 'Subtask inventory postconditions verified against fresh bot state',
    initialState, actions: structuredClone(actions),
    reflection: args.summary ? { facts: [], heuristics: {
      preConditions: 'See recorded initial state and action prerequisites.', strategySteps: args.summary,
      postConditions: JSON.stringify(args.goal_items),
    } } : undefined,
  };
}
