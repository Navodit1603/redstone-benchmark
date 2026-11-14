import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { BotManager } from '../bot-manager.js';
import { dataResult, errorResult } from '@yearn-for-mines/shared';
import { findClosestMatches } from '../utils/string-match.js';
import type { Bot } from 'mineflayer';

import { getInventoryCount } from '../inventory.js';

type Recipe = ReturnType<Bot['recipesAll']>[number];

export interface RecipeIngredientRequirement {
  itemName: string;
  required: number;
  available: number;
  missing: number;
}

export interface RecipePlan {
  recipe: ReturnType<Bot['recipesAll']>[number];
  itemName: string;
  amount: number;
  outputPerCraft: number;
  craftsNeeded: number;
  requiresCraftingTable: boolean;
  ingredients: RecipeIngredientRequirement[];
  missingIngredients: RecipeIngredientRequirement[];
}

function getRecipeOutputCount(recipe: Recipe, targetItemId: number): number {
  if (recipe?.result?.id === targetItemId && typeof recipe?.result?.count === 'number' && recipe.result.count > 0) {
    return recipe.result.count;
  }

  if (Array.isArray(recipe?.delta)) {
    const out = recipe.delta.find((d) => d.id === targetItemId && d.count > 0);
    if (out && typeof out.count === 'number' && out.count > 0) {
      return out.count;
    }
  }

  return 1;
}

function recipeKey(recipe: Recipe): string {
  const deltas = Array.isArray(recipe?.delta)
    ? recipe.delta
      .map((d) => `${d.id}:${d.count}`)
      .sort()
      .join('|')
    : '';
  const requiresTable = recipe?.requiresTable ? 'table' : 'hand';
  const resultId = recipe?.result?.id ?? 'na';
  const resultCount = recipe?.result?.count ?? 'na';
  return `${requiresTable}:${resultId}:${resultCount}:${deltas}`;
}

export function resolveRecipePlan(bot: Bot, itemName: string, amount: number):
  | { plan: RecipePlan }
  | { error: string } {
  const itemType = bot.registry.itemsByName[itemName];
  if (!itemType) {
    const validNames = Object.keys(bot.registry.itemsByName);
    const suggestions = findClosestMatches(itemName, validNames, 3);
    const suggestionsStr = suggestions.length > 0 ? ` Did you mean: '${suggestions.join("', '")}'?` : '';
    return { error: `Unknown item '${itemName}'.${suggestionsStr}` };
  }

  const tableBlockId = bot.registry.blocksByName.crafting_table?.id;
  // Recipe enumeration only checks whether a table was supplied; no world mutation.
  const table = tableBlockId === undefined ? null
    : { type: tableBlockId, name: 'crafting_table' } as NonNullable<ReturnType<Bot['blockAt']>>;
  const allRecipesNoTable = bot.recipesAll(itemType.id, null, null);
  const allRecipesWithTable = table ? bot.recipesAll(itemType.id, null, table) : [];

  const merged = [...allRecipesNoTable, ...allRecipesWithTable];
  const deduped = new Map<string, Recipe>();
  for (const recipe of merged) {
    deduped.set(recipeKey(recipe), recipe);
  }

  const recipes = Array.from(deduped.values());
  if (recipes.length === 0) {
    return { error: `No recipe found for '${itemName}' in the connected server's recipe registry.` };
  }

  const evaluated = recipes.map((recipe) => {
    const outputPerCraft = getRecipeOutputCount(recipe, itemType.id);
    const craftsNeeded = Math.max(0, Math.ceil((amount - getInventoryCount(bot, itemName)) / outputPerCraft));

    const ingredients: RecipeIngredientRequirement[] = [];
    if (Array.isArray(recipe.delta)) {
      for (const delta of recipe.delta) {
        if (delta.count >= 0) continue;
        const ingredientName = bot.registry.items[delta.id]?.name ?? `item_${delta.id}`;
        const required = Math.abs(delta.count) * craftsNeeded;
        const available = getInventoryCount(bot, ingredientName);
        const missing = Math.max(0, required - available);
        ingredients.push({ itemName: ingredientName, required, available, missing });
      }
    }

    const missingIngredients = ingredients.filter((i) => i.missing > 0);
    const totalMissing = missingIngredients.reduce((sum, i) => sum + i.missing, 0);

    return {
      recipe,
      outputPerCraft,
      craftsNeeded,
      ingredients,
      missingIngredients,
      totalMissing,
      requiresCraftingTable: Boolean(recipe.requiresTable),
    };
  });

  evaluated.sort((a, b) => {
    if (a.totalMissing !== b.totalMissing) return a.totalMissing - b.totalMissing;
    if (a.requiresCraftingTable !== b.requiresCraftingTable) return Number(a.requiresCraftingTable) - Number(b.requiresCraftingTable);
    return a.ingredients.length - b.ingredients.length;
  });

  const best = evaluated[0];

  return {
    plan: {
      recipe: best.recipe,
      itemName,
      amount,
      outputPerCraft: best.outputPerCraft,
      craftsNeeded: best.craftsNeeded,
      requiresCraftingTable: best.requiresCraftingTable,
      ingredients: best.ingredients,
      missingIngredients: best.missingIngredients,
    },
  };
}

export function formatRecipePlan(plan: RecipePlan): string {
  const ingredientText = plan.ingredients.length > 0
    ? plan.ingredients
      .map((i) => `${i.required}x ${i.itemName} (have ${i.available})`)
      .join('\n  - ')
    : 'No ingredients required';

  const missingText = plan.missingIngredients.length > 0
    ? plan.missingIngredients.map((i) => `${i.missing}x ${i.itemName}`).join(', ')
    : 'None';

  return [
    `Recipe lookup for ${plan.amount}x ${plan.itemName} (connected server registry):`,
    `- Output per craft: ${plan.outputPerCraft}`,
    `- Craft operations needed: ${plan.craftsNeeded}`,
    `- Requires crafting table: ${plan.requiresCraftingTable ? 'yes' : 'no'}`,
    `- Ingredients: ${plan.ingredients.length > 0 ? `\n  - ${ingredientText}` : ingredientText}`,
    `- Missing ingredients: ${missingText}`,
  ].join('\n');
}

export function registerRecipeLookupTool(server: McpServer, botManager: BotManager): void {
  server.registerTool('get_recipe', {
    title: 'Get Recipe',
    description: 'Query the connected server crafting registry for required ingredients, missing ingredients, yield and table requirement. amount is the TOTAL inventory target; this query performs no actions.',
    inputSchema: {
      item_name: z.string(),
      amount: z.number().int().positive().max(64).default(1),
    },
  }, async ({ item_name, amount }) => {
    const bot = botManager.currentBot;
    if (!bot) return errorResult('Bot not connected');

    try {
      const recipeResult = resolveRecipePlan(bot, item_name, amount ?? 1);
      if ('error' in recipeResult) return errorResult(recipeResult.error);
      const { recipe: _recipe, ...plan } = recipeResult.plan;
      return dataResult(plan);
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  });
}
