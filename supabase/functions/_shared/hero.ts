// Герой на сервере: чтение, создание, запись с блокировкой по версии.
import { migrateHero, newHero, type HeroState } from './core/hero.ts';
import { insert, select, update } from './db.ts';

interface HeroRow {
  user_id: number;
  state: HeroState;
  version: number;
}

export async function loadHero(userId: number, name: string): Promise<{ hero: HeroState; version: number }> {
  const row = (await select<HeroRow>('heroes', `user_id=eq.${userId}&select=user_id,state,version`))[0];
  if (row) return { hero: migrateHero(row.state), version: row.version };
  const hero = newHero(`tg${userId}`, name || 'Игрок', Date.now());
  await insert('heroes', { user_id: userId, state: hero, version: 0 }, true);
  return { hero, version: 0 };
}

/** Записать героя, если версия не изменилась; иначе — false (кто-то записал раньше). */
export async function saveHero(userId: number, hero: HeroState, version: number): Promise<boolean> {
  const rows = await update<HeroRow>('heroes', `user_id=eq.${userId}&version=eq.${version}`, { state: hero, version: version + 1, updated_at: new Date().toISOString() });
  return rows.length > 0;
}
