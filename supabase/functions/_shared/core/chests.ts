// Ежедневные сундучки: серия входов без пропусков, 7 уровней. Пропуск сбрасывает серию на 1-й день,
// вернуть её можно только просмотром рекламы — в течение суток после пропуска.
import { hashString, mulberry32 } from './rng.ts';
import { invAdd } from './items.ts';
import type { HeroState } from './hero.ts';
import { GameError } from './types.ts';

export const CHEST_DAYS = 7;
const DAY = 24 * 3_600_000;

export function dayStr(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** Таблица наград по дню серии (1..7). */
export const CHEST_TABLE: { money: number; items: number; energyChance: number; tips?: boolean; rare?: boolean; gemChance: number; gems: [number, number] }[] = [
  { money: 100, items: 0, energyChance: 0, gemChance: 0, gems: [0, 0] },
  { money: 150, items: 0, energyChance: 0.3, gemChance: 0, gems: [0, 0] },
  { money: 200, items: 1, energyChance: 0, gemChance: 0, gems: [0, 0] },
  { money: 250, items: 1, energyChance: 0, gemChance: 0, gems: [0, 0] },
  { money: 300, items: 1, energyChance: 0, tips: true, gemChance: 0.1, gems: [1, 1] },
  { money: 400, items: 2, energyChance: 0, gemChance: 0.15, gems: [1, 1] },
  { money: 600, items: 2, energyChance: 0, rare: true, gemChance: 0.3, gems: [1, 3] },
];

export interface StreakStatus {
  /** Сундучок сегодня уже открыт. */
  opened: boolean;
  /** Какой день серии будет у сегодняшнего сундучка. */
  next: number;
  /** Серия прервалась и её ещё можно вернуть рекламой: до какого дня она дошла. */
  restorable: number;
}

export function streakStatus(h: HeroState, at: number): StreakStatus {
  const today = dayStr(at);
  const st = h.streak;
  if (st.last === today) return { opened: true, next: st.day, restorable: st.lostOn === today && st.lostDay ? st.lostDay : 0 };
  if (!st.last || st.last === dayStr(at - DAY)) return { opened: false, next: st.last ? (st.day % CHEST_DAYS) + 1 : 1, restorable: 0 };
  // Пропуск: вернуть можно, если пропущен ровно один день
  const restorable = st.last === dayStr(at - 2 * DAY) ? st.day : 0;
  return { opened: false, next: 1, restorable };
}

export interface ChestReward {
  day: number;
  money: number;
  items: string[];
  gems: number;
}

/** Открыть сегодняшний сундучок. Награды кладутся в героя. */
export function openChest(h: HeroState, at: number): ChestReward {
  const status = streakStatus(h, at);
  if (status.opened) throw new GameError('chest_opened');
  const today = dayStr(at);
  if (status.next === 1 && status.restorable) {
    h.streak.lostDay = status.restorable;
    h.streak.lostOn = today;
  } else {
    delete h.streak.lostDay;
    delete h.streak.lostOn;
  }
  const day = status.next;
  const row = CHEST_TABLE[day - 1];
  const rnd = mulberry32(hashString(`${h.id}:${today}:chest`));
  const items: string[] = [];
  if (row.energyChance && rnd() < row.energyChance) items.push('con:energy');
  const common = ['con:tips', 'con:tips', 'con:patience'];
  for (let i = 0; i < row.items; i++) {
    if (row.rare && i === 0) items.push(rnd() < 0.5 ? 'con:energy' : 'con:patience');
    else if (row.tips && i === 0) items.push('con:tips');
    else items.push(day >= 6 ? common[Math.floor(rnd() * 3)] : 'con:tips');
  }
  let gems = 0;
  if (row.gemChance && rnd() < row.gemChance) gems = row.gems[0] + Math.floor(rnd() * (row.gems[1] - row.gems[0] + 1));
  h.wallet += row.money;
  for (const id of items) invAdd(h, id, 1, Infinity); // расходники — стопками, место всегда найдётся
  h.gemsPending = (h.gemsPending ?? 0) + gems;
  h.streak.day = day;
  h.streak.last = today;
  return { day, money: row.money, items, gems };
}

/** Вернуть прерванную серию после просмотра рекламы. */
export function restoreStreak(h: HeroState, at: number) {
  const status = streakStatus(h, at);
  if (!status.restorable) throw new GameError('nothing_to_restore');
  const today = dayStr(at);
  if (status.opened) {
    // Сегодняшний сундучок уже открыт первым днём — серия продолжится со следующего
    h.streak.day = (status.restorable % CHEST_DAYS) + 1;
  } else {
    // Ещё не открыт — делаем вид, что вчера был вход: сегодня откроется следующий день серии
    h.streak.last = dayStr(at - DAY);
    h.streak.day = status.restorable;
  }
  delete h.streak.lostDay;
  delete h.streak.lostOn;
  void today;
}
