// Кубок барист: одна особая смена из 7 гостей. Одна попытка, потом личный таймер 24 часа.
// Группа — 20 участников одной лиги с общим seed; пока игроков мало, места добивают боты.
// Снаряжение и баффы выключены, продукты свои — склад кофейни не тратится, Кубок работает и без кофейни.
import { CONFIG, DRINK_LIST, type DrinkId } from './content.ts';
import { drinkLevel } from './orders.ts';
import { mulberry32 } from './rng.ts';
import { verifyShiftLog, type MachineFx, type ShiftEvent } from './shiftlog.ts';
import type { ShiftGuest, ShiftPlan } from './types.ts';
import { shiftSegments, waveArrivals } from './engine.ts';
import { npcCupHeroes } from './npc.ts';

export const CUP_GUESTS = 7;
export const CUP_GROUP = 20;
export const CUP_COOLDOWN = 24 * 3_600_000;
/** Сколько длится попытка (с запасом на приход гостей). */
export const CUP_DURATION = 120_000;

export const LEAGUES = [
  { ru: 'Бронза', en: 'Bronze', icon: '🥉', mult: 1 },
  { ru: 'Серебро', en: 'Silver', icon: '🥈', mult: 1.25 },
  { ru: 'Золото', en: 'Gold', icon: '🥇', mult: 1.5 },
  { ru: 'Платина', en: 'Platinum', icon: '💠', mult: 2 },
  { ru: 'Бриллиант', en: 'Diamond', icon: '💎', mult: 2.5 },
];

/** Машина Кубка — одинаковая у всех (двухрожковая). */
export const CUP_FX: MachineFx = { shotMs: 1600, steamMs: 1300, whipMs: 1200, waterMs: 1200, machineHeads: 2 };

/** Напитки Кубка: без сезонных и не выше 2-го уровня — честно для всех. */
export const CUP_DRINKS: DrinkId[] = DRINK_LIST.filter((d) => !d.season && drinkLevel(d.id) <= 2).map((d) => d.id);

/** План конкурсной смены по seed группы — у всех в группе одинаковый. */
export function cupPlan(seed: number, startedAt: number): ShiftPlan {
  const rnd = mulberry32(seed);
  const guests: ShiftGuest[] = [];
  for (let k = 0; k < CUP_GUESTS; k++) {
    const order = CUP_DRINKS[Math.floor(rnd() * CUP_DRINKS.length)];
    guests.push({ order, milk: 'regular', patienceMs: Math.round((CONFIG.basePatienceMs + rnd() * 4000) * CONFIG.patienceMult), arriveMs: 0, takeaway: rnd() < 0.3 });
  }
  const segs = shiftSegments(rnd);
  const times = waveArrivals(guests.length, CUP_DURATION, segs, rnd);
  guests.forEach((g, i) => (g.arriveMs = times[i]));
  return { v: 2, seed, startedAt, durationMs: CUP_DURATION, segments: segs, guests, catInCafe: false, tipBonus: 0, priceMult: 1 };
}

/** Очки: верно поданные, скорость, ошибки. Журнал не сошёлся с правилами — 0. */
export function cupScore(plan: ShiftPlan, log: ShiftEvent[]): { score: number; served: number; wrong: number; left: number; ok: boolean } {
  const chk = verifyShiftLog(plan, log, CUP_FX);
  let score = 0;
  let served = 0;
  let wrong = 0;
  let left = 0;
  for (const r of chk.results) {
    const g = plan.guests[r.i];
    if (r.outcome === 'served') {
      served++;
      score += 1000 + Math.round(500 * Math.max(0, 1 - r.waitMs / g.patienceMs));
    } else if (r.outcome === 'wrong') {
      wrong++;
      score += 200;
    } else left++;
  }
  return { score: chk.ok ? score : 0, served, wrong, left, ok: chk.ok };
}

/** Старые имена ботов (до кофеен-соседей). */
export const BOT_NAMES = ['Аня', 'Миша', 'Лиза', 'Тимур', 'Оля', 'Саша', 'Дима', 'Катя', 'Ваня', 'Нина', 'Гоша', 'Вера', 'Рома', 'Юля', 'Артём', 'Соня', 'Лёва', 'Маша', 'Костя', 'Зоя', 'Эрик', 'Ася'];

const FEMALE = new Set(['Аня', 'Лиза', 'Оля', 'Саша', 'Катя', 'Нина', 'Вера', 'Юля', 'Соня', 'Маша', 'Зоя', 'Ася']);

export interface CupEntry {
  id: string;
  name: string;
  score: number;
  bot?: boolean;
  avatar?: number;
  /** Кофейня участника (у ботов — кофейня-сосед). */
  cafe?: string;
}

/** Боты группы: результаты от seed группы, разброс под лигу (в Бронзе ошибаются и медлят, в Бриллианте почти идеальны). */
export function cupBots(seed: number, league: number, n: number): CupEntry[] {
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  const skill = [0.55, 0.65, 0.75, 0.85, 0.93][Math.max(0, Math.min(4, league))];
  const out: CupEntry[] = [];
  const heroes = npcCupHeroes();
  const used = new Set<string>();
  for (let k = 0; k < n; k++) {
    let score = 0;
    const s = Math.min(0.99, Math.max(0.2, skill + (rnd() - 0.5) * 0.3));
    for (let g = 0; g < CUP_GUESTS; g++) {
      const r = rnd();
      if (r < s) score += 1000 + Math.round(500 * Math.min(1, Math.max(0, s - 0.3 + (rnd() - 0.5) * 0.4)));
      else if (r < s + (1 - s) * 0.6) score += 200;
    }
    // Соперники — герои кофеен-соседей (без повторов в группе)
    let h = heroes[Math.floor(rnd() * heroes.length)];
    for (let tries = 0; tries < 10 && used.has(h.name + h.cafe); tries++) h = heroes[Math.floor(rnd() * heroes.length)];
    used.add(h.name + h.cafe);
    out.push({ id: `bot${k}`, name: h.name, score, bot: true, avatar: h.avatar, cafe: h.cafe });
  }
  return out;
}

/** Таблица группы: реальные участники + боты до 20. */
export function cupTable(seed: number, league: number, players: CupEntry[]): CupEntry[] {
  const real = players.slice(0, CUP_GROUP);
  const bots = cupBots(seed, league, CUP_GROUP - real.length);
  return [...real, ...bots].sort((a, b) => b.score - a.score);
}

/** Награда за место (деньги в личный кошелёк). */
export function cupReward(place: number, league: number): number {
  let base: number;
  if (place === 1) base = 600;
  else if (place === 2) base = 450;
  else if (place === 3) base = 350;
  else if (place <= 10) base = Math.round(200 - ((place - 4) * 80) / 6);
  else base = Math.round(100 - ((Math.min(20, place) - 11) * 50) / 9);
  return Math.round(base * LEAGUES[Math.max(0, Math.min(4, league))].mult);
}

/** Неделя для лиг (понедельник UTC). */
export function cupWeek(at: number): string {
  const d = new Date(at);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/** Пороги лиг по среднему лучших 5 результатов недели (недостающие попытки — нули): выше — вверх, ниже — вниз. */
export const LEAGUE_UP = [6500, 7500, 8500, 9300, Infinity];
export const LEAGUE_DOWN = [-Infinity, 3500, 4500, 5500, 6500];

export function weekAvg(best: number[]): number {
  const top = best
    .slice()
    .sort((a, b) => b - a)
    .slice(0, 5);
  return Math.round(top.reduce((a, b) => a + b, 0) / 5);
}

/** Новая неделя: лига меняется по итогам прошлой. */
export function rollLeague(league: number, best: number[]): number {
  const avg = weekAvg(best);
  if (avg >= LEAGUE_UP[league]) return Math.min(4, league + 1);
  if (avg < LEAGUE_DOWN[league]) return Math.max(0, league - 1);
  return league;
}
