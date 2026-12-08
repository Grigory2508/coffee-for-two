// Герой-сотрудник: живёт вне кофейни и переходит вместе с игроком.
// Кошелёк и опыт хранятся в герое; в состоянии кофейни у игрока лежит только то,
// что накопилось, пока он не заходил (зарплата со смен коллег).
// Перед командой кофейни кошелёк и опыт героя «вливаются» в игрока, после — забираются обратно.
import { apply, getPlayer, level, type ApplyResult } from './engine.ts';
import { CONFIG } from './content.ts';
import type { CafeState, Command, HomeRoom, PlayerId } from './types.ts';
import { GameError } from './types.ts';
import type { ShiftEvent } from './shiftlog.ts';
import type { CupEntry } from './cup.ts';
import { ENERGY_DRINK, PATIENCE_BUFF, TIPS_BUFF, capBonus, gearBonus, invAdd, invTake, itemDef, type HeroBonus } from './items.ts';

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

/** Свой питомец героя: живёт в доме, переезжает с героем. Шкалы 0..100 на момент updatedAt. */
export interface HeroPet {
  kind: 'cat' | 'dog';
  skin: number;
  name: string;
  hunger: number;
  mood: number;
  updatedAt: number;
  pettedAt: number;
  adoptedAt: number;
}

export const PET_SKINS = 4;
export const HERO_NAME_MAX = 20;
export const AVATARS = 12;

/** Имя героя: без управляющих символов и лишних пробелов, до 20 знаков. */
export function cleanHeroName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, HERO_NAME_MAX)
    .trim();
}

/** Шкалы питомца на момент at (без записи). */
export function petNow(pet: HeroPet, at: number): HeroPet {
  const hours = Math.max(0, at - pet.updatedAt) / 3_600_000;
  return { ...pet, hunger: Math.max(0, pet.hunger - hours * CONFIG.catHungerPerHour), mood: Math.max(0, pet.mood - hours * CONFIG.catMoodPerHour), updatedAt: at };
}

/** Все бонусы героя для роли: снаряжение и бафф на смену, с потолками. */
export function heroBonus(h: HeroState, role: 'barista' | 'manager'): HeroBonus {
  const b = gearBonus(h.inv, h.equip, role);
  for (const f of BONUS_SOURCES) f(h, role, b);
  return capBonus(b);
}

/** Дополнительные источники бонусов (бафф расходника и т. п.). */
export const BONUS_SOURCES: ((h: HeroState, role: 'barista' | 'manager', b: HeroBonus) => void)[] = [
  // Бафф на одну смену — только бариста за стойкой
  (h, role, b) => {
    if (role !== 'barista' || !h.buff) return;
    if (h.buff.id === 'con:tips') b.tipPct += TIPS_BUFF;
    if (h.buff.id === 'con:patience') b.patienceMs += PATIENCE_BUFF * CONFIG.basePatienceMs;
  },
];

/** Бонус к уюту от героя: питомец (без ухода — грустит, бонус пропадает). */
export function heroJoy(h: HeroState, at: number): number {
  let joy = 0;
  if (h.pet) {
    const p = petNow(h.pet, at);
    if (p.hunger > 30) joy += Math.round((p.mood / 100) * CONFIG.heroPetJoy);
  }
  return Math.min(CONFIG.heroJoyMax, joy);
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
  /** Аватар 1..AVATARS; 0 — первая буква имени. */
  avatar?: number;
  /** Дом героя: слот → uid. */
  home: Record<string, string>;
  /** Дом героя как комната: открыт ли, сколько вложено, обои. Без поля — ещё не переносили из кофейни. */
  room?: { open: boolean; fund: number; wallpaper?: string; wallpapers?: string[] };
  /** Питомец героя. */
  pet: null | HeroPet;
  /** Серия ежедневных входов и сундучки. */
  streak: { day: number; last: string; lostDay?: number; lostOn?: string };
  /** Кубок барист: когда можно следующий, лига, очки недели. */
  cup: { nextAt: number; league: number; week: string; best: number[]; groupSeq?: number; active?: { group: string; seed: number; startedAt: number } };
  /** Активный бафф на ближайшую смену. */
  buff?: { id: string; until?: number };
  /** Лайки и чаевые другим кофейням сегодня (по одному на кофейню в день). */
  social?: { day: string; liked: string[]; tipped: string[] };
  /** Самоцветы из сундучков: попадают игроку при следующем действии в кофейне. */
  gemsPending?: number;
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
  if (h.pet === undefined || (h.pet && h.pet.hunger === undefined)) h.pet = null;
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
export function injectHero(s: CafeState, h: HeroState, at = Date.now()) {
  const p = getPlayer(s, h.id);
  if (!p) return;
  // Имя героя видят коллеги в кофейне
  if (h.name) p.name = h.name;
  p.avatar = h.avatar;
  p.heroJoy = heroJoy(h, at);
  p.gear = heroBonus(h, p.role);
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

// ---------- дом героя ↔ личная комната в кофейне ----------
// Источник правды — герой. В кофейне лежит зеркало (bed:<id>), чтобы движок считал бодрость и счастье,
// пока игрок не заходит. Перед командой зеркало переписывается из героя, после — изменения забираются.

const bedKey = (h: HeroState) => `bed:${h.id}`;

/** Записать дом героя в комнату кофейни (если она есть и дом уже перенесён). */
export function injectHome(s: CafeState, h: HeroState): boolean {
  const r = s.home?.rooms[bedKey(h)];
  if (!r || !h.room) return false;
  const ids = new Set<string>();
  for (const it of h.inv) if (itemDef(it.id)?.place.includes('home')) ids.add(it.id);
  r.owned = [...ids];
  const placed: HomeRoom['placed'] = {};
  for (const [slot, uid] of Object.entries(h.home)) {
    const it = h.inv.find((x) => x.uid === uid);
    if (it) (placed as Record<string, string>)[slot] = it.id;
  }
  r.placed = placed;
  r.open = h.room.open;
  r.fund = h.room.fund;
  r.wallpaper = h.room.wallpaper;
  r.wallpapers = h.room.wallpapers;
  return true;
}

/** Забрать комнату кофейни в дом героя: новые покупки становятся вещами, расстановка — слотами. */
export function sweepHome(s: CafeState, h: HeroState) {
  const r = s.home?.rooms[bedKey(h)];
  if (!r) return;
  for (const id of r.owned) {
    if (!h.inv.some((x) => x.id === id)) invAdd(h, id, 1, Infinity);
  }
  // Дом ещё не переносили: то, что герой расставил без кофейни, сохраняем
  const home: Record<string, string> = h.room ? {} : { ...h.home };
  for (const [slot, id] of Object.entries(r.placed)) {
    const it = h.inv.find((x) => x.id === id);
    if (it && id) home[slot] = it.uid;
  }
  h.home = home;
  h.room = { open: r.open, fund: r.fund, wallpaper: r.wallpaper, wallpapers: r.wallpapers };
}

/** Команда кофейни с героем: влить → выполнить → забрать. Для клиента и сервера одинаково. */
export function applyWithHero(s: CafeState, h: HeroState, cmd0: Command, at: number): { res: ApplyResult; hero: HeroState } {
  const hero = migrateHero(structuredClone(h));
  const before = structuredClone(s);
  let cmd = cmd0;
  if (cmd.type === 'receiveItem' || cmd.type === 'drinkEnergy') throw new GameError('bad_command');
  if (cmd.type === 'useItem') {
    // Энергетик пьётся в кофейне: бодрость живёт у игрока кофейни
    const it = hero.inv.find((x) => x.uid === (cmd0 as { uid: string }).uid);
    if (!it || it.id !== 'con:energy') throw new GameError('bad_item');
    invTake(hero, it.uid);
    cmd = { type: 'drinkEnergy', amount: ENERGY_DRINK };
  }
  if (cmd.type === 'giftItem') {
    // Подарок кофейне: вещь уходит из инвентаря героя в зал или комнату отдыха
    const it = hero.inv.find((x) => x.uid === (cmd0 as { uid: string }).uid);
    const def = it && itemDef(it.id);
    if (!it || !def) throw new GameError('no_item');
    if (!def.place.includes('hall') && !def.place.includes('rest')) throw new GameError('bad_item');
    if (Object.values(hero.home).includes(it.uid) || Object.values(hero.equip).includes(it.uid)) throw new GameError('item_placed');
    invTake(hero, it.uid);
    cmd = { type: 'receiveItem', id: it.id };
  }
  const pending = getPlayer(before, hero.id)?.wallet ?? 0;
  injectHero(before, hero, at);
  const me0 = getPlayer(before, hero.id);
  if (me0 && hero.gemsPending) {
    me0.gems = (me0.gems ?? 0) + hero.gemsPending;
    hero.gemsPending = 0;
  }
  const homeIn = injectHome(before, hero);
  const xp0 = getPlayer(before, hero.id);
  const bx = xp0?.baristaXp ?? 0;
  const mx = xp0?.managerXp ?? 0;
  const res = apply(before, { actor: hero.id, at, cmd });
  const me1 = getPlayer(res.state, hero.id);
  if (me1?.gear?.xpPct) {
    // Снаряжение ускоряет рост мастерства
    me1.baristaXp += Math.round(Math.max(0, me1.baristaXp - bx) * me1.gear.xpPct);
    me1.managerXp += Math.round(Math.max(0, me1.managerXp - mx) * me1.gear.xpPct);
  }
  if (me1) {
    // Бафф действует одну смену
    if (hero.buff && (cmd.type === 'finishShift' || cmd.type === 'abandonShift')) delete hero.buff;
    sweepHero(res.state, hero, at);
    // Только что вступил: комната кофейни пустая — пишем в неё дом героя; дом ещё не переносили — берём из кофейни
    if (!homeIn && hero.room) injectHome(res.state, hero);
    else sweepHome(res.state, hero);
    me1.heroJoy = heroJoy(hero, at);
    me1.gear = heroBonus(hero, me1.role);
  }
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
  avatar?: number;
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
  return { id: h.id, name: h.name, level: heroLevel(h), xp: h.xp, equip, home, pet: h.pet, cafes: h.cafes, league: h.cup.league, avatar: h.avatar };
}

// ---------- команды героя (без кофейни) ----------

export type HeroCommand =
  | { type: 'heroRename'; name: string }
  | { type: 'heroAvatar'; n: number }
  | { type: 'heroLike'; code: string }
  | { type: 'heroTip'; code: string }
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
  /** group и seed подставляет сервер (группа своей лиги); клиентские значения сервер отбрасывает. */
  | { type: 'cupStart'; group?: string; seed?: number }
  /** rivals подставляет сервер: кто из живых игроков группы уже сыграл. */
  | { type: 'cupFinish'; log: ShiftEvent[]; rivals?: CupEntry[] };

export interface CupInfo {
  seed: number;
  startedAt: number;
  league: number;
  group: string;
  score?: number;
  served?: number;
  wrong?: number;
  left?: number;
  ok?: boolean;
  table?: CupEntry[];
}

export interface HeroResult {
  hero: HeroState;
  /** Что выпало из сундучка, итог Кубка и т. п. — для экрана. */
  reward?: { money?: number; gems?: number; items?: string[]; place?: number; of?: number; day?: number };
  /** Кубок: смена (cupStart) или итог (cupFinish). */
  cup?: CupInfo;
}

