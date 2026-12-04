// Заказы (сборка вне смены) и звёзды заведения — контент и чистые функции.
// Генерация детерминированная: клиент и сервер получают одни и те же предложения дня.
import { CONFIG, DESSERTS, DESSERT_ORDER, DRINK_LIST, DRINKS, inSeason, type DessertId, type DrinkId, type L10n, type MilkKind } from './content.ts';
import { hashString, mulberry32 } from './rng.ts';

export type ClientId =
  | 'cowork' | 'office' | 'school' | 'bookclub' | 'yoga' | 'startup' | 'library' | 'theatre'
  | 'wedding' | 'festival';

export interface OrderClient {
  name: L10n;
  icon: string;
  /** Крупный заказ: 20–30 позиций, открывается с 3★. */
  big?: boolean;
}

export const ORDER_CLIENTS: Record<ClientId, OrderClient> = {
  cowork: { name: { ru: 'Коворкинг «Улей»', en: 'Hive coworking' }, icon: '💻' },
  office: { name: { ru: 'Офис на третьем этаже', en: 'Third-floor office' }, icon: '🏢' },
  school: { name: { ru: 'Учительская школы №7', en: 'School No. 7 staff room' }, icon: '🏫' },
  bookclub: { name: { ru: 'Книжный клуб', en: 'Book club' }, icon: '📚' },
  yoga: { name: { ru: 'Йога-студия', en: 'Yoga studio' }, icon: '🧘' },
  startup: { name: { ru: 'Стартап за углом', en: 'Startup round the corner' }, icon: '🚀' },
  library: { name: { ru: 'Районная библиотека', en: 'District library' }, icon: '🏛️' },
  theatre: { name: { ru: 'Театр, репетиция', en: 'Theatre rehearsal' }, icon: '🎭' },
  wedding: { name: { ru: 'Свадьба в саду', en: 'Garden wedding' }, icon: '💐', big: true },
  festival: { name: { ru: 'Городской фестиваль', en: 'City festival' }, icon: '🎪', big: true },
};
const SMALL_CLIENTS = (Object.keys(ORDER_CLIENTS) as ClientId[]).filter((c) => !ORDER_CLIENTS[c].big);
const BIG_CLIENTS = (Object.keys(ORDER_CLIENTS) as ClientId[]).filter((c) => ORDER_CLIENTS[c].big);

export interface OrderLine {
  drink?: DrinkId;
  milk?: MilkKind;
  dessert?: DessertId;
  qty: number;
  done: number;
}

export interface Order {
  id: string;
  client: ClientId;
  lines: OrderLine[];
  /** Предложение — до конца дня; принятый заказ — до какого момента (мс) нужно отправить всё. */
  deadline: number;
  /** Сколько суток даётся на заказ с момента, как его взяли. */
  days: number;
  big?: boolean;
  reward: number;
  rep: number;
  acceptedAt?: number;
  acceptedBy?: string;
}

export interface OrdersState {
  day: string;
  offers: Order[];
  active: Order[];
  completed: number;
  bigCompleted: number;
  expired: number;
}

export function newOrders(): OrdersState {
  return { day: '', offers: [], active: [], completed: 0, bigCompleted: 0, expired: 0 };
}

const DAY = 86_400_000;
const ALT: MilkKind[] = ['oat', 'lactoFree', 'coconut'];

/** Цена одной позиции заказа (без множителя заказа). */
export function lineUnitPrice(l: OrderLine): number {
  if (l.dessert) return DESSERTS[l.dessert].price;
  if (!l.drink) return 0;
  const alt = DRINKS[l.drink].recipe.dairy && l.milk && l.milk !== 'regular' ? CONFIG.altMilkPrice : 0;
  return DRINKS[l.drink].price + alt;
}

export function orderTotal(o: Order): number {
  return o.lines.reduce((a, l) => a + l.qty, 0);
}
export function orderDone(o: Order): number {
  return o.lines.reduce((a, l) => a + l.done, 0);
}


/** Три предложения дня. dayStart — полночь UTC этого дня. */
export function genOffers(code: string, day: string, dayStart: number, level: number, menu: DrinkId[]): Order[] {
  const stars = Math.max(0, level - 1);
  const rnd = mulberry32(hashString(`${code}:orders:${day}`));
  const pickW = <T,>(items: [T, number][]): T => {
    const total = items.reduce((a, [, w]) => a + w, 0);
    let r = rnd() * total;
    for (const [x, w] of items) if ((r -= w) <= 0) return x;
    return items[items.length - 1][0];
  };
  const pool = DRINK_LIST.filter((d) => inSeason(d.id, dayStart + DAY / 2) && drinkLevel(d.id) <= Math.max(1, level));
  const inMenu = pool.filter((d) => menu.includes(d.id));
  const offers: Order[] = [];
  const usedClients = new Set<ClientId>();
  for (let k = 0; k < CONFIG.orderOffers; k++) {
    const big = level >= 4 && k === CONFIG.orderOffers - 1 && rnd() < 0.5;
    const list = (big ? BIG_CLIENTS : SMALL_CLIENTS).filter((c) => !usedClients.has(c));
    const client = list[Math.floor(rnd() * list.length) % list.length];
    usedClients.add(client);
    const lo = big ? 20 : 6 + stars * 2;
    const hi = big ? 30 : 10 + stars * 2;
    let total = lo + Math.floor(rnd() * (hi - lo + 1));
    const lines: OrderLine[] = [];
    // десерты — иногда, 2–6 штук
    if (rnd() < 0.4) {
      const d = pickW(DESSERT_ORDER.map((x) => [x, DESSERTS[x].pop] as [DessertId, number]));
      const q = Math.min(total - 2, 2 + Math.floor(rnd() * 5));
      lines.push({ dessert: d, qty: q, done: 0 });
      total -= q;
    }
    const nDrinks = Math.min(total, 1 + (rnd() < 0.5 ? 1 : 0) + (big ? 1 : 0));
    const used = new Set<DrinkId>();
    for (let j = 0; j < nDrinks; j++) {
      // чаще из меню кофейни; иногда — напиток, который ещё надо открыть
      const src = (inMenu.length && rnd() < 0.75 ? inMenu : pool).filter((d) => !used.has(d.id));
      const dr = pickW((src.length ? src : pool).map((d) => [d, d.pop] as [(typeof pool)[number], number]));
      used.add(dr.id);
      const q = j === nDrinks - 1 ? total : Math.max(1, Math.round(total / (nDrinks - j)));
      total -= q;
      const milk: MilkKind = dr.recipe.dairy && level >= ALT_MILK_LEVEL && rnd() < 0.25 ? ALT[Math.floor(rnd() * ALT.length) % ALT.length] : 'regular';
      lines.push({ drink: dr.id, milk, qty: q, done: 0 });
    }
    // напитки первыми
    lines.sort((a, b) => (a.drink ? 0 : 1) - (b.drink ? 0 : 1));
    const days = big ? 3 : 1 + Math.floor(rnd() * 3);
    const sum = lines.reduce((a, l) => a + lineUnitPrice(l) * l.qty, 0);
    const qty = lines.reduce((a, l) => a + l.qty, 0);
    offers.push({
      id: `${day}-${k}`,
      client,
      lines,
      deadline: dayStart + DAY,
      days,
      big: big || undefined,
      reward: Math.round(sum * (big ? CONFIG.bigOrderRewardMult : CONFIG.orderRewardMult)),
      rep: Math.min(5, 1 + Math.floor(qty / 6)),
    });
  }
  return offers;
}

// ---------- уровень кофейни (бывшие звёзды) ----------

export interface LevelInfo {
  /** Цена перехода на этот уровень (замораживается при заявке). */
  cost: number;
  /** Рейтинг кофейни для заявки и средняя оценка смены с инспектором. */
  rating: number;
  /** Сколько людей может быть в команде. */
  team: number;
  /** Сколько заказов можно держать одновременно. */
  orders: number;
  /** Крупные заказы. */
  bigOrders: boolean;
}

/** Индекс = уровень − 1. */
export const LEVELS: LevelInfo[] = [
  { cost: 0, rating: 0, team: 2, orders: 1, bigOrders: false },
  { cost: 15000, rating: 4.0, team: 3, orders: 1, bigOrders: false },
  { cost: 30000, rating: 4.2, team: 4, orders: 2, bigOrders: false },
  { cost: 60000, rating: 4.5, team: 5, orders: 2, bigOrders: true },
  { cost: 120000, rating: 4.8, team: 6, orders: 3, bigOrders: true },
];
export const LEVEL_MAX = LEVELS.length;
/** Невозвратный сбор за вызов инспектора. */
export const LEVEL_FEE = 0.05;

/** На каком уровне открывается напиток. Сезонные — со 2-го. */
export const DRINK_LEVEL: Partial<Record<DrinkId, number>> = {
  espresso: 1, americano: 1, cappuccino: 1, latte: 1, doppio: 1, macchiato: 1, cortado: 1,
  ristretto: 2, lungo: 2, romano: 2, conPanna: 2, flatWhite: 2, piccolo: 2, cinnamonCap: 2, caramelLatte: 2, rafClassic: 2,
  mocha: 3, rafCaramel: 3, rafSalted: 3, rafHazelnut: 3, rafHoney: 3, rafPopcorn: 3,
  rafPistachio: 4, rafCitrus: 4, rafLavender: 4, rafHalva: 4, rafCoconut: 4, rafRaspberry: 4,
  rafPumpkin: 2, rafGingerbread: 2, rafMandarin: 2,
};
export function drinkLevel(d: DrinkId): number {
  return DRINK_LEVEL[d] ?? 1;
}
/** Растительное молоко — с 3-го уровня. */
export const ALT_MILK_LEVEL = 3;

/** Сложность напитка — число шагов рецепта. */
export function drinkComplexity(d: DrinkId): number {
  const r = DRINKS[d].recipe;
  return 2 + (r.flavor ? 1 : 0) + (r.dairy ? 1 : 0) + (r.texture ? 1 : 0) + (r.ice ? 1 : 0) + (r.topping ? 1 : 0) + (r.water ? 1 : 0) + (r.whip ? 1 : 0);
}

/** Три экзаменационных напитка уровня: самые сложные из открывающихся на нём (без сезонных). */
export function examDrinks(level: number): DrinkId[] {
  const list = DRINK_LIST.filter((d) => drinkLevel(d.id) === level && !d.season).map((d) => d.id);
  return list
    .map((id, i) => ({ id, c: drinkComplexity(id), p: DRINKS[id].price, i }))
    .sort((a, b) => b.c - a.c || b.p - a.p || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.id);
}

/** Что инспектор добавляет к заказу на переходе с уровня level: 3→4 — другое молоко, 4→5 — молоко или десерт. */
export function examExtra(level: number): 'none' | 'altMilk' | 'altMilkOrDessert' {
  return level >= 4 ? 'altMilkOrDessert' : level >= 3 ? 'altMilk' : 'none';
}

export type LevelCheckKey = 'money' | 'rating' | 'exam' | 'stock' | 'barista' | 'pending' | 'retry' | 'max';
export interface LevelCheck {
  key: LevelCheckKey;
  ok: boolean;
  have?: number | string;
  need?: number | string;
  /** Чего не хватает: id напитков. */
  missing?: string[];
}

export function orderSlots(level: number): number {
  return LEVELS[Math.max(0, Math.min(LEVEL_MAX, level) - 1)].orders;
}
