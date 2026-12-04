// Герой-сотрудник: живёт вне кофейни и переходит вместе с игроком.
// Кошелёк и опыт хранятся в герое; в состоянии кофейни у игрока лежит только то,
// что накопилось, пока он не заходил (зарплата со смен коллег).
// Перед командой кофейни кошелёк и опыт героя «вливаются» в игрока, после — забираются обратно.
import { apply, getPlayer, level, type ApplyResult } from './engine.ts';
import type { CafeState, Command, PlayerId } from './types.ts';

export interface HeroCafe {
  code: string;
  name: string;
  from: number;
  to?: number;
}

/** Предмет в инвентаре героя или кофейни (каталог — в items.ts). */
export interface ItemStack {
  /** Уникальный id экземпляра. */
  uid: string;
  /** id предмета в каталоге. */
  id: string;
  /** Для расходников — сколько штук в стопке. */
  n: number;
}

export interface HeroState {
  v: 1;
  id: PlayerId;
  name: string;
  createdAt: number;
  updatedAt: number;
  xp: { barista: number; manager: number };
  wallet: number;
  /** Инвентарь героя: снаряжение, вещи для дома, расходники. */
  inv: ItemStack[];
  /** Надетое снаряжение: слот → uid. */
  equip: Record<string, string>;
  /** Дом героя: слот → uid. */
  home: Record<string, string>;
  /** Питомец героя. */
  pet: null | { kind: 'cat' | 'dog'; skin: number; name: string; fedAt: number; pettedAt: number; adoptedAt: number };
  /** Серия ежедневных входов и сундучки. */
  streak: { day: number; last: string; lostDay?: number; lostOn?: string };
  /** Кубок барист: когда можно следующий, лига, очки недели. */
  cup: { nextAt: number; league: number; week: string; best: number[]; groupSeq?: number };
  /** Активный бафф на ближайшую смену. */
  buff?: { id: string; until?: number };
  cafes: HeroCafe[];
  /** Счётчик для uid предметов. */
  seq: number;
}

export function newHero(id: PlayerId, name: string, at: number): HeroState {
  return {
    v: 1,
    id,
    name,
    createdAt: at,
    updatedAt: at,
    xp: { barista: 0, manager: 0 },
    wallet: 0,
    inv: [],
    equip: {},
    home: {},
    pet: null,
    streak: { day: 0, last: '' },
    cup: { nextAt: 0, league: 0, week: '', best: [] },
    cafes: [],
    seq: 0,
  };
}

/** Старые записи и записи из других версий — к текущей схеме. */
export function migrateHero(h: HeroState): HeroState {
  if (!h.inv) h.inv = [];
  if (!h.equip) h.equip = {};
  if (!h.home) h.home = {};
  if (h.pet === undefined) h.pet = null;
  if (!h.streak) h.streak = { day: 0, last: '' };
  if (!h.cup) h.cup = { nextAt: 0, league: 0, week: '', best: [] };
  if (!h.cafes) h.cafes = [];
  if (typeof h.seq !== 'number') h.seq = 0;
  if (!h.xp) h.xp = { barista: 0, manager: 0 };
  if (typeof h.wallet !== 'number') h.wallet = 0;
  return h;
}

/** Общий уровень героя — по суммарному опыту обеих ролей. */
export function heroLevel(h: HeroState): number {
  return level(h.xp.barista + h.xp.manager);
}

/** Отметить кофейню в истории героя (вступил, создал, ушёл). */
export function noteCafe(h: HeroState, s: CafeState | null, at: number) {
  const open = h.cafes.find((c) => !c.to);
  if (open && (!s || open.code !== s.code)) open.to = at;
  if (s && !h.cafes.some((c) => c.code === s.code && !c.to)) h.cafes.push({ code: s.code, name: s.name, from: at });
  if (h.cafes.length > 20) h.cafes = h.cafes.slice(-20);
}

/** Влить героя в игрока кофейни: кошелёк = герой + накопленное в кофейне, опыт — больший из двух. */
export function injectHero(s: CafeState, h: HeroState) {
  const p = getPlayer(s, h.id);
  if (!p) return;
  p.wallet = Math.max(0, (p.wallet ?? 0) + h.wallet);
  p.baristaXp = Math.max(p.baristaXp ?? 0, h.xp.barista);
  p.managerXp = Math.max(p.managerXp ?? 0, h.xp.manager);
}

/** Забрать кошелёк и опыт из игрока обратно в героя. В кофейне кошелёк обнуляется, опыт остаётся копией. */
export function sweepHero(s: CafeState, h: HeroState, at: number) {
  const p = getPlayer(s, h.id);
  if (!p) return;
  h.wallet = Math.max(0, p.wallet ?? 0);
  p.wallet = 0;
  h.xp.barista = Math.max(h.xp.barista, p.baristaXp ?? 0);
  h.xp.manager = Math.max(h.xp.manager, p.managerXp ?? 0);
  if (p.name && p.name !== h.name) h.name = p.name;
  h.updatedAt = at;
}

/** Команда кофейни с героем: влить → выполнить → забрать. Для клиента и сервера одинаково. */
export function applyWithHero(s: CafeState, h: HeroState, cmd: Command, at: number): { res: ApplyResult; hero: HeroState } {
  const hero = structuredClone(h);
  const before = structuredClone(s);
  const pending = getPlayer(before, hero.id)?.wallet ?? 0;
  injectHero(before, hero);
  const res = apply(before, { actor: hero.id, at, cmd });
  if (getPlayer(res.state, hero.id)) sweepHero(res.state, hero, at);
  else {
    // Игрок ушёл из кофейни этой командой: накопленная там зарплата остаётся с героем
    hero.wallet += Math.max(0, pending);
    hero.updatedAt = at;
  }
  noteCafe(hero, res.state.players.some((p) => p.id === hero.id) ? res.state : null, at);
  return { res, hero };
}

/** Кошелёк, который видит игрок: в герое плюс накопленное в кофейне. */
export function walletOf(h: HeroState | null, s: CafeState | null): number {
  const p = s && h ? getPlayer(s, h.id) : undefined;
  return (h?.wallet ?? 0) + (p?.wallet ?? 0);
}

/** Карточка героя, которую видят другие. */
export interface HeroCard {
  id: PlayerId;
  name: string;
  level: number;
  xp: { barista: number; manager: number };
  equip: Record<string, string>;
  home: Record<string, string>;
  pet: HeroState['pet'];
  cafes: HeroCafe[];
  league: number;
}

export function heroCard(h: HeroState): HeroCard {
  const equip: Record<string, string> = {};
  for (const [slot, uid] of Object.entries(h.equip)) {
    const it = h.inv.find((x) => x.uid === uid);
    if (it) equip[slot] = it.id;
  }
  const home: Record<string, string> = {};
  for (const [slot, uid] of Object.entries(h.home)) {
    const it = h.inv.find((x) => x.uid === uid);
    if (it) home[slot] = it.id;
  }
  return { id: h.id, name: h.name, level: heroLevel(h), xp: h.xp, equip, home, pet: h.pet, cafes: h.cafes, league: h.cup.league };
}

// ---------- команды героя (без кофейни) ----------

export type HeroCommand =
  | { type: 'heroRename'; name: string }
  | { type: 'heroBuy'; id: string }
  | { type: 'heroSell'; uid: string }
  | { type: 'heroEquip'; uid: string }
  | { type: 'heroUnequip'; slot: string }
  | { type: 'heroPlace'; uid: string; slot: string }
  | { type: 'heroUnplace'; slot: string }
  | { type: 'heroUse'; uid: string }
  | { type: 'openChest' }
  | { type: 'restoreStreak'; adProof: string }
  | { type: 'adoptPet'; kind: 'cat' | 'dog'; skin: number; name: string }
  | { type: 'feedPet' }
  | { type: 'petPet' }
  | { type: 'cupStart' }
  | { type: 'cupFinish'; result: CupResult };

export interface CupResult {
  served: number;
  wrong: number;
  left: number;
  ms: number;
}

export interface HeroResult {
  hero: HeroState;
  /** Что выпало из сундучка, итог Кубка и т. п. — для экрана. */
  reward?: { money?: number; gems?: number; items?: string[]; place?: number; of?: number };
  /** Для cupStart: смена Кубка. */
  cup?: { seed: number; group: number };
}

