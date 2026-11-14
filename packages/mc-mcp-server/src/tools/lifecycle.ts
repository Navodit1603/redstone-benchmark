import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { BotManager } from '../bot-manager.js';
import { DEFAULT_MINECRAFT_VERSION, textResult, errorResult, dataResult, transientErrorResult } from '@yearn-for-mines/shared';
import { Vec3 } from 'vec3';

export function registerBotConnectTool(server: McpServer, botManager: BotManager): void {
  server.registerTool(
    'bot_connect',
    {
      title: 'Connect Bot',
      description: 'Connect the bot to a Minecraft server',
      inputSchema: {
        host: z.string().default(botManager.defaults?.host ?? 'localhost').describe('Server hostname or IP address'),
        port: z.number().int().min(1).max(65535).default(botManager.defaults?.port ?? 25565).describe('Server port'),
        username: z.string().default(botManager.defaults?.username ?? 'YearnForMines').describe('Bot username'),
        version: z.string().default(botManager.defaults?.version ?? DEFAULT_MINECRAFT_VERSION).describe('Minecraft version'),
        auth: z.enum(['offline', 'microsoft']).default(botManager.defaults?.auth ?? 'offline').describe('Authentication mode'),
      },
    },
    async ({ host, port, username, version, auth }) => {
      // If already connected, return current connection details
      if (botManager.isConnected) {
        const bot = botManager.currentBot;
        return dataResult({
          connected: true,
          username: bot?.username ?? 'Unknown',
          spawnPoint: bot ? { x: bot.spawnPoint.x, y: bot.spawnPoint.y, z: bot.spawnPoint.z } : undefined,
          alreadyConnected: true,
        });
      }

      const result = await botManager.connect({ host, port, username, version, auth });

      if (!result.success) {
        // Connection failures are transient (server may come back up)
        return transientErrorResult(result.error ?? 'Failed to connect');
      }

      return dataResult({
        connected: true,
        username: result.username,
        spawnPoint: result.spawnPoint,
      });
    }
  );
}

export function registerBotDisconnectTool(server: McpServer, botManager: BotManager): void {
  server.registerTool(
    'bot_disconnect',
    {
      title: 'Disconnect Bot',
      description: 'Disconnect the bot from the Minecraft server',
      inputSchema: {},
    },
    async () => {
      const result = botManager.disconnect();

      if (!result.success) {
        return errorResult(result.error ?? 'Failed to disconnect');
      }

      return textResult('Bot disconnected successfully.');
    }
  );
}

export function registerBotRespawnTool(server: McpServer, botManager: BotManager): void {
  server.registerTool(
    'bot_respawn',
    {
      title: 'Respawn Bot',
      description: 'Respawn the bot after death',
      inputSchema: {},
    },
    async () => {
      const result = botManager.respawn();

      if (!result.success) {
        return errorResult(result.error ?? 'Failed to respawn');
      }

      return dataResult({
        respawned: true,
        spawnPoint: result.spawnPoint,
      });
    }
  );
}

export function registerBotStatusTool(server: McpServer, botManager: BotManager): void {
  server.registerTool(
    'bot_status',
    {
      title: 'Bot Status',
      description: 'Get the current connection status of the bot without side effects',
      inputSchema: {},
    },
    async () => {
      const bot = botManager.currentBot;
      if (!bot) {
        return dataResult({
          connected: false,
          username: null,
          position: null,
          health: null,
          gameMode: null,
          inventory: [],
        });
      }

      const nearbyEntities = Object.values(bot.entities || {})
        .filter(e => e && e !== bot.entity && e.name && e.isValid !== false && e.position)
        .map(entity => ({ entity, distance: Math.hypot(entity.position.x - bot.entity.position.x,
          entity.position.y - bot.entity.position.y, entity.position.z - bot.entity.position.z) }))
        .filter(({ distance }) => distance <= 16)
        .map(({ entity: e, distance: dist }) => {
          return {
            name: e.name,
            type: e.type,
            health: (e as typeof e & { health?: number }).health ?? null,
            distance: Math.round(dist * 10) / 10,
            position: {
              x: Math.floor(e.position.x),
              y: Math.floor(e.position.y),
              z: Math.floor(e.position.z),
            },
          };
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 10);

      const inventory = typeof bot.inventory?.items === 'function'
        ? bot.inventory.items().map(i => ({ name: i.name, count: i.count }))
        : [];

      return dataResult({
        connected: true,
        username: bot.username,
        actionState: botManager.actionState,
        position: {
          x: bot.entity.position.x,
          y: bot.entity.position.y,
          z: bot.entity.position.z,
        },
        dimension: bot.game?.dimension,
        health: bot.health ?? 20,
        food: bot.food,
        oxygen: bot.oxygenLevel,
        heldItem: bot.heldItem?.name ?? null,
        effects: bot.entity.effects,
        timeOfDay: bot.time?.timeOfDay,
        isRaining: bot.isRaining,
        localTerrain: [[0, -1, 0], [0, 0, 0], [0, 1, 0], [0, 2, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(([dx, dy, dz]) => {
          const position = new Vec3(Math.floor(bot.entity.position.x) + dx, Math.floor(bot.entity.position.y) + dy, Math.floor(bot.entity.position.z) + dz);
          return { position, block: bot.blockAt?.(position)?.name ?? 'unloaded' };
        }),
        recentEvents: botManager.events.peek().filter(event => ['chat', 'death', 'player_damage', 'item_pickup', 'kicked'].includes(event.type)).slice(-8),
        gameMode: bot.game?.gameMode ?? 'survival',
        inventory,
        nearbyEntities,
      });
    }
  );
}

export function registerLifecycleTools(server: McpServer, botManager: BotManager): void {
  registerBotConnectTool(server, botManager);
  registerBotDisconnectTool(server, botManager);
  registerBotRespawnTool(server, botManager);
  registerBotStatusTool(server, botManager);
}
