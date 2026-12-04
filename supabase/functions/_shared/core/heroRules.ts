// Команды героя, которые не требуют кофейни: покупки, инвентарь, дом, питомец, сундучки, Кубок.
import { migrateHero, type HeroCommand, type HeroResult, type HeroState } from './hero.ts';
import { GameError } from './types.ts';

export function applyHero(h0: HeroState, cmd: HeroCommand, at: number): HeroResult {
  const h = migrateHero(structuredClone(h0));
  let r: HeroResult = { hero: h };
  switch (cmd.type) {
    case 'heroRename':
      h.name = String(cmd.name).slice(0, 24) || h.name;
      break;
    default:
      throw new GameError('bad_command');
  }
  r.hero.updatedAt = at;
  return r;
}
