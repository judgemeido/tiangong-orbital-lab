import type { GameId, GameModule } from './game-interface';
import { GAME_METAS, isValidGameId } from './game-metas';

export { GAME_METAS, isValidGameId };

const loadedModules = new Map<GameId, GameModule>();

const LOADERS: Record<GameId, () => Promise<GameModule>> = {
  docking: async () => (await import('../games/01-docking')).dockingGame,
  solar: async () => (await import('../games/02-solar')).solarGame,
  eva: async () => (await import('../games/03-eva')).evaGame,
  'robotic-arm': async () => (await import('../games/04-robotic-arm')).roboticArmGame,
  eclss: async () => (await import('../games/05-eclss')).eclssGame,
  debris: async () => (await import('../games/06-debris')).debrisGame,
  botany: async () => (await import('../games/07-botany')).botanyGame,
  'zero-g-lab': async () => (await import('../games/08-zero-g-lab')).zeroGLabGame,
};

export async function loadGameModule(id: GameId): Promise<GameModule> {
  const cached = loadedModules.get(id);
  if (cached) return cached;
  const loader = LOADERS[id];
  if (!loader) {
    throw new Error(`Unknown game module: ${id}`);
  }
  const mod = await loader();
  loadedModules.set(id, mod);
  return mod;
}
