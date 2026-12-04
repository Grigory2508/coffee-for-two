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
  add({ id: d.id, kind: decorish ? 'decor' : 'furniture', place, slot: d.slot, name: d.name, icon: SLOT_ICON[d.slot] ?? '📦', price: d.cost, tier: d.variant });
}

// Зал кофейни.
const HALL_ICON: Record<string, string> = { table: '🪑', window: '🪟', chandelier: '💡', sconces: '🕯️', picture: '🖼️', poster: '📜', shelf: '📚', plant: '🪴' };
for (const h of HALL_ITEMS) {
  const base = h.slot.replace(/\d$/, '');
  add({ id: `hall:${h.id}`, kind: 'decor', place: ['hall'], slot: h.slot, name: h.name, icon: HALL_ICON[base] ?? '✨', price: h.cost, tier: h.tier });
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
