// Предметы: единый каталог поверх старых каталогов (мебель квартиры, зал, посуда, техника)
// плюс снаряжение героя и расходники. Любой предмет — вещь в инвентаре; эффект работает,
// когда предмет стоит в слоте (расходники — при использовании).
import { CAFE_SLOTS, CAFE_SLOT_ORDER, DECOR, HALL_ITEMS, ROOM_SLOTS, type CafeSlot, type DecorSlot, type L10n } from './content.ts';
import { CUP_COST, CUP_DESIGNS, VESSELS, VESSEL_ORDER, type CupDesign, type Vessel } from './menu.ts';
import type { ItemStack } from './hero.ts';
import { GameError } from './types.ts';

/** Тип вещи — по нему фильтр в инвентаре. */
export type ItemKind = 'gear' | 'furniture' | 'decor' | 'equipment' | 'cups' | 'consumable';
export const ITEM_KINDS: ItemKind[] = ['gear', 'furniture', 'decor', 'equipment', 'cups', 'consumable'];

/** Где предмет может стоять. */
export type ItemPlace = 'hero' | 'home' | 'rest' | 'hall' | 'counter' | 'cups' | 'none';

export interface ItemDef {
  id: string;
  kind: ItemKind;
  /** Где ставится. */
  place: ItemPlace[];
  /** Тип слота: кофемашина — только в слот кофемашины. */
  slot: string;
  name: L10n;
  icon: string;
  /** Цена в магазине; продажа — за половину. */
  price: number;
  /** Требования: уровень кофейни (для вещей кофейни) или героя (снаряжение). */
  req?: { cafe?: number; hero?: number };
  /** Класс/вариант 0..2 — для рамки. */
  tier: number;
  /** Складывается в стопку (расходники). */
  stack?: boolean;
  /** Спрайт public/art/<art>.webp; нет — показывается icon. */
  art?: string;
}

export const SELL_SHARE = 0.5;
export const HERO_INV_CAP = 24;

const DEF: Record<string, ItemDef> = {};
const add = (d: ItemDef) => (DEF[d.id] = d);

const SLOT_ICON: Partial<Record<DecorSlot, string>> = {
  wall: '🖼️', window: '🪟', rug: '🟫', sofa: '🛋️', table: '🪑', lamp: '💡', plant: '🪴', shelf: '📚',
  stove: '🍳', fridge: '🧊', dining: '🍽️', coffeemaker: '☕', bed: '🛏️', desk: '🖥️', wardrobe: '🚪',
};
const BED_SLOTS = new Set<string>(ROOM_SLOTS.bedroom);
const SHARED_SLOTS = new Set<string>([...ROOM_SLOTS.hall, ...ROOM_SLOTS.kitchen]);

// Мебель квартиры: в дом героя — спальные слоты, в комнату отдыха — гостиная и кухня.
for (const d of DECOR) {
  const place: ItemPlace[] = [];
  if (BED_SLOTS.has(d.slot)) place.push('home');
  if (SHARED_SLOTS.has(d.slot)) place.push('rest');
  const decorish = d.joy > 0 && d.rest === 0;
  add({ id: d.id, kind: decorish ? 'decor' : 'furniture', place, slot: d.slot, name: d.name, icon: SLOT_ICON[d.slot] ?? '📦', price: d.cost, tier: d.variant, art: `home-${d.id}` });
}

// Зал кофейни.
const HALL_ICON: Record<string, string> = { table: '🪑', window: '🪟', chandelier: '💡', sconces: '🕯️', picture: '🖼️', poster: '📜', shelf: '📚', plant: '🪴' };
for (const h of HALL_ITEMS) {
  const base = h.slot.replace(/\d$/, '');
  add({ id: `hall:${h.id}`, kind: 'decor', place: ['hall'], slot: h.slot, name: h.name, icon: HALL_ICON[base] ?? '✨', price: h.cost, tier: h.tier, art: h.art });
}

// Посуда: набор «форма-рисунок».
for (const v of VESSEL_ORDER) {
  for (const design of Object.keys(CUP_DESIGNS) as CupDesign[]) {
    const price = CUP_COST[v]?.[design] ?? 0;
    add({
      id: `cup:${v}-${design}`,
      kind: 'cups',
      place: ['cups'],
      slot: `cup:${v}`,
      name: { ru: `${VESSELS[v].name.ru} · ${CUP_DESIGNS[design].name.ru}`, en: `${VESSELS[v].name.en} · ${CUP_DESIGNS[design].name.en}` },
      icon: v === 'paper' ? '🥤' : '☕',
      price,
      tier: design === 'solid' ? 0 : design === 'art' ? 2 : 1,
      art: `cup-${v}-${design}`,
    });
  }
}

// Техника за стойкой: классы 1–3 нынешних слотов.
const EQ_REQ = [1, 2, 3];
for (const slot of CAFE_SLOT_ORDER) {
  CAFE_SLOTS[slot].levels.forEach((lv, i) =>
    add({
      id: `eq:${slot}:${i + 1}`,
      kind: 'equipment',
      place: ['counter'],
      slot,
      name: { ru: `${CAFE_SLOTS[slot].name.ru}: ${lv.name.ru}`, en: `${CAFE_SLOTS[slot].name.en}: ${lv.name.en}` },
      icon: CAFE_SLOTS[slot].icon,
      price: lv.cost,
      req: { cafe: EQ_REQ[i] },
      tier: i,
      art: slot === 'storage' ? 'storage' : `${slot}-${i + 1}`,
    }),
  );
}

/** Каталог можно расширять из других модулей (снаряжение, расходники). */
export function registerItem(d: ItemDef) {
  add(d);
}

export function itemDef(id: string): ItemDef | undefined {
  return DEF[id];
}

export function allItems(): ItemDef[] {
  return Object.values(DEF);
}

export function sellPrice(id: string): number {
  return Math.floor((DEF[id]?.price ?? 0) * SELL_SHARE);
}

/** id предмета зала в каталоге (в состоянии кофейни — без префикса). */
export function hallItemId(id: string) {
  return `hall:${id}`;
}
export function cupItemId(v: Vessel, d: CupDesign) {
  return `cup:${v}-${d}`;
}
export function eqItemId(slot: CafeSlot, lvl: number) {
  return `eq:${slot}:${lvl}`;
}

// ---------- инвентарь героя ----------

/** Сколько ячеек занято: стопка — одна ячейка. */
export function invUsed(inv: ItemStack[]): number {
  return inv.length;
}

/** Положить предмет в инвентарь героя (стопки для расходников). */
export function invAdd(h: { inv: ItemStack[]; seq: number }, id: string, n = 1, cap = HERO_INV_CAP): ItemStack {
  const d = DEF[id];
  if (!d) throw new GameError('bad_item');
  if (d.stack) {
    const st = h.inv.find((x) => x.id === id);
    if (st) {
      st.n += n;
      return st;
    }
  }
  if (h.inv.length >= cap) throw new GameError('inv_full');
  const st: ItemStack = { uid: `i${++h.seq}`, id, n: d.stack ? n : 1 };
  h.inv.push(st);
  return st;
}

/** Убрать n штук (или весь предмет) по uid. */
export function invTake(h: { inv: ItemStack[] }, uid: string, n = 1): ItemStack {
  const i = h.inv.findIndex((x) => x.uid === uid);
  if (i < 0) throw new GameError('no_item');
  const st = h.inv[i];
  if (st.n > n) {
    st.n -= n;
    return { ...st, n };
  }
  h.inv.splice(i, 1);
  return st;
}

// ---------- снаряжение героя ----------

export type GearRole = 'barista' | 'manager';
export type GearStat = 'tipPct' | 'patienceMs' | 'energyCut' | 'xpPct' | 'discountPct';

export interface GearSlotDef {
  role: GearRole;
  stat: GearStat;
  icon: string;
  name: L10n;
}

export const GEAR_SLOTS: Record<string, GearSlotDef> = {
  apron: { role: 'barista', stat: 'tipPct', icon: '🥼', name: { ru: 'Фартук', en: 'Apron' } },
  shoes: { role: 'barista', stat: 'energyCut', icon: '👟', name: { ru: 'Обувь', en: 'Shoes' } },
  watch: { role: 'barista', stat: 'patienceMs', icon: '⌚', name: { ru: 'Часы', en: 'Watch' } },
  pitcher: { role: 'barista', stat: 'patienceMs', icon: '🫖', name: { ru: 'Питчер', en: 'Pitcher' } },
  tamper: { role: 'barista', stat: 'tipPct', icon: '🔨', name: { ru: 'Темпер', en: 'Tamper' } },
  badge: { role: 'barista', stat: 'xpPct', icon: '📛', name: { ru: 'Значок', en: 'Badge' } },
  notebook: { role: 'manager', stat: 'discountPct', icon: '📒', name: { ru: 'Блокнот', en: 'Notebook' } },
  phone: { role: 'manager', stat: 'xpPct', icon: '📱', name: { ru: 'Телефон', en: 'Phone' } },
  laptop: { role: 'manager', stat: 'discountPct', icon: '💻', name: { ru: 'Ноутбук', en: 'Laptop' } },
  cards: { role: 'manager', stat: 'xpPct', icon: '📇', name: { ru: 'Визитки', en: 'Business cards' } },
};
export const GEAR_ORDER = Object.keys(GEAR_SLOTS);

/** Значение характеристики по редкости: обычное, редкое, эпическое. */
export const GEAR_STAT: Record<GearStat, [number, number, number]> = {
  tipPct: [0.03, 0.06, 0.1],
  patienceMs: [500, 1000, 1800],
  energyCut: [1, 2, 3],
  xpPct: [0.05, 0.1, 0.15],
  discountPct: [0.02, 0.04, 0.06],
};
export const GEAR_PRICE = [300, 900, 2400];
export const GEAR_HERO_LEVEL = [0, 3, 6];
const RARITY: L10n[] = [
  { ru: 'обычный', en: 'common' },
  { ru: 'редкий', en: 'rare' },
  { ru: 'эпический', en: 'epic' },
];

for (const slot of GEAR_ORDER) {
  const g = GEAR_SLOTS[slot];
  for (const tier of [0, 1, 2]) {
    add({
      id: `gear:${slot}:${tier}`,
      kind: 'gear',
      place: ['hero'],
      slot,
      name: { ru: `${g.name.ru} (${RARITY[tier].ru})`, en: `${RARITY[tier].en[0].toUpperCase()}${RARITY[tier].en.slice(1)} ${g.name.en.toLowerCase()}` },
      icon: g.icon,
      price: GEAR_PRICE[tier],
      req: GEAR_HERO_LEVEL[tier] ? { hero: GEAR_HERO_LEVEL[tier] } : undefined,
      tier,
      art: `gear-${slot}`,
    });
  }
}

/** Бонусы героя, которые работают в кофейне. У каждого — потолок. */
export interface HeroBonus {
  tipPct: number;
  patienceMs: number;
  energyCut: number;
  xpPct: number;
  discountPct: number;
}

/** Потолки суммы (снаряжение + бафф). Снаряжение само по себе до +20% чаевых и +3,6 с терпения. */
export const BONUS_CAP: HeroBonus = { tipPct: 0.75, patienceMs: 6000, energyCut: 4, xpPct: 0.3, discountPct: 0.12 };

export function emptyBonus(): HeroBonus {
  return { tipPct: 0, patienceMs: 0, energyCut: 0, xpPct: 0, discountPct: 0 };
}

/** Сложить бонусы со всех источников и обрезать потолками. */
export function capBonus(b: HeroBonus): HeroBonus {
  const out = emptyBonus();
  for (const k of Object.keys(out) as (keyof HeroBonus)[]) out[k] = Math.min(BONUS_CAP[k], Math.max(0, b[k]));
  return out;
}

/** Что даёт надетое снаряжение для роли (чужая роль — без бонуса). */
export function gearBonus(inv: ItemStack[], equip: Record<string, string>, role: GearRole): HeroBonus {
  const b = emptyBonus();
  for (const [slot, uid] of Object.entries(equip)) {
    const it = inv.find((x) => x.uid === uid);
    const d = it && DEF[it.id];
    const g = GEAR_SLOTS[slot];
    if (!d || !g || g.role !== role || d.slot !== slot) continue;
    b[g.stat] += GEAR_STAT[g.stat][d.tier];
  }
  return b;
}

// ---------- расходники ----------

export const CONSUMABLES: Record<string, { name: L10n; icon: string; price: number; tier: number; buff?: boolean; desc: L10n }> = {
  'con:energy': { name: { ru: 'Энергетик', en: 'Energy drink' }, icon: '🧃', price: 400, tier: 2, desc: { ru: '+30 бодрости сразу', en: '+30 energy now' } },
  'con:tips': { name: { ru: 'Счастливая монетка', en: 'Lucky coin' }, icon: '🪙', price: 160, tier: 1, buff: true, desc: { ru: '×1,5 чаевых на одну смену', en: '×1.5 tips for one shift' } },
  'con:patience': { name: { ru: 'Ароматная свеча', en: 'Scented candle' }, icon: '🕯️', price: 260, tier: 2, buff: true, desc: { ru: '+15% терпения гостей на одну смену', en: '+15% guest patience for one shift' } },
};
export const ENERGY_DRINK = 30;
export const PATIENCE_BUFF = 0.15;
export const TIPS_BUFF = 0.5;

for (const [id, c] of Object.entries(CONSUMABLES)) {
  add({ id, kind: 'consumable', place: ['none'], slot: 'consumable', name: c.name, icon: c.icon, price: c.price, tier: c.tier, stack: true, art: id.replace(':', '-') });
}
