// Рейтинги, карточки кофеен и лента «Город» — общие для сервера и клиента.
// Кофейни-соседи вставляются в рейтинги так же, как живые: никакой разницы в выдаче.
import type { Logo } from './content.ts';
import { cafeLevel, dayKey, rating, slotLevel, weekId } from './engine.ts';
import { CAFE_SLOT_ORDER } from './content.ts';
import { npcCard, npcCupChampion, npcEvents, npcProfile, npcState, visibleNpcs, type CafeCard, type CityEvent } from './npc.ts';
import type { CafeState } from './types.ts';

export type { CafeCard, CityEvent } from './npc.ts';

export interface BoardRow {
  code: string;
  name: string;
  logo: Logo | null;
  points: number;
  you: boolean;
}

export interface Boards {
  today: BoardRow[];
  week: BoardRow[];
  all: BoardRow[];
}

/** Живая кофейня для рейтинга (то, что сервер достаёт из таблицы). */
export interface RealRow {
  code: string;
  name: string;
  logo: Logo | null;
  today: { day: string; points: number } | null;
  weekId: string;
  week: number;
  all: number;
}

const LIMIT = 100;

/** Сколько живых кофеен считаем активными (играли на этой неделе). */
export function activeReal(rows: RealRow[], at: number): number {
  const wk = weekId(at);
  return rows.filter((r) => r.weekId === wk && r.week > 0).length;
}

/** Рейтинги: живые + видимые соседи, по убыванию очков. Своя кофейня всегда в списке. */
export function mergeBoards(real: RealRow[], at: number, myCode: string | null): Boards {
  const day = dayKey(at);
  const wk = weekId(at);
  const npcs = visibleNpcs(at, activeReal(real, at)).map((p) => ({ p, s: npcState(p, at) }));
  const board = (realPts: (r: RealRow) => number, npcPts: (s: ReturnType<typeof npcState>) => number): BoardRow[] => {
    const rows: BoardRow[] = [
      ...real.map((r) => ({ code: r.code, name: r.name, logo: r.logo, points: realPts(r), you: r.code === myCode })),
      ...npcs.map(({ p, s }) => ({ code: p.code, name: p.name, logo: p.logo, points: npcPts(s), you: false })),
    ];
    const list = rows
      .filter((r) => r.points > 0 || r.you)
      .sort((a, b) => b.points - a.points)
      .slice(0, LIMIT);
    if (myCode && !list.some((r) => r.you)) {
      const mine = rows.find((r) => r.you);
      if (mine) list.push(mine);
    }
    return list;
  };
  return {
    today: board(
      (r) => (r.today?.day === day ? r.today.points : 0),
      (s) => (s.today.day === day ? s.today.points : 0),
    ),
    week: board(
      (r) => (r.weekId === wk ? r.week : 0),
      (s) => (s.week.id === wk ? s.week.points : 0),
    ),
    all: board(
      (r) => r.all,
      (s) => s.all,
    ),
  };
}

/** Карточка живой кофейни из её состояния. */
export function realCard(s: CafeState): CafeCard {
  const hall: Record<string, string> = {};
  for (const [slot, id] of Object.entries(s.hall?.placed ?? {})) if (id) hall[slot] = id as string;
  return {
    code: s.code,
    name: s.name,
    logo: s.logo,
    level: cafeLevel(s),
    rating: rating(s) ?? 0,
    points: s.stats.points ?? 0,
    team: s.players.map((p) => ({ name: p.name, avatar: p.avatar, role: p.role })),
    hall,
    wall: s.hall.wall,
    floor: s.hall.floor,
    levels: Object.fromEntries(CAFE_SLOT_ORDER.map((sl) => [sl, slotLevel(s, sl)])) as CafeCard['levels'],
    pet: s.cat ? { kind: s.cat.kind ?? 'cat', skin: 0, name: s.cat.name, mood: s.cat.mood } : null,
    likes: s.social?.likes ?? 0,
    tips: s.social?.tips ?? 0,
    openedAt: s.createdAt ?? 0,
  };
}

/** Карточка соседа по коду (или null, если это не сосед). */
export function npcCardByCode(code: string, at: number): CafeCard | null {
  const p = npcProfile(code);
  return p && p.bornAt <= at ? npcCard(p, at) : null;
}

/** Живые события для ленты: повышения уровня и открытия. */
export interface RealEventRow {
  code: string;
  name: string;
  createdAt: number;
  levelUp: { at: number; pass: boolean; level: number } | null;
}

const DAY = 24 * 3_600_000;

/** Лента «Город» за последние 3 дня: открытия, новые уровни, чемпион Кубка дня. */
export function cityFeed(at: number, real: RealEventRow[], realActive: number, cupBest: { who: string; cafe: string; score: number; at: number } | null): CityEvent[] {
  const since = at - 3 * DAY;
  const out: CityEvent[] = npcEvents(at, realActive);
  for (const r of real) {
    if (r.createdAt >= since) out.push({ at: r.createdAt, kind: 'opened', cafe: r.name, code: r.code });
    if (r.levelUp?.pass && r.levelUp.at >= since) out.push({ at: r.levelUp.at, kind: 'level_up', cafe: r.name, code: r.code, level: r.levelUp.level });
  }
  // Кубок вчерашнего и сегодняшнего дня
  for (const d of [1, 0]) {
    const dayStart = Math.floor(at / DAY) * DAY - d * DAY;
    const champ = npcCupChampion(dayStart);
    const real = d === 0 ? cupBest : null;
    const best = real && real.score > champ.score ? real : { ...champ, at: dayStart + 20 * 3_600_000 };
    // Сегодняшнего чемпиона показываем только вечером, когда большинство уже сыграло
    if (d === 0 && at < dayStart + 20 * 3_600_000 && !real) continue;
    out.push({ at: Math.min(at, best.at), kind: 'cup_day', cafe: best.cafe, who: best.who, score: best.score });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 30);
}
