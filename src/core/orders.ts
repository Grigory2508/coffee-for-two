// Заказы (сборка вне смены) и звёзды заведения — контент и чистые функции.
// Генерация детерминированная: клиент и сервер получают одни и те же предложения дня.
import { CONFIG, DESSERTS, DESSERT_ORDER, DRINK_LIST, DRINKS, HALL_ORDER, inSeason, type CafeSlot, type DessertId, type DrinkId, type L10n, type MilkKind } from './content.ts';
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

/** Сколько заказов можно держать одновременно: 1, с 2★ — 2, с 4★ — 3. */
export function orderSlots(stars: number): number {
  return 1 + (stars >= 2 ? 1 : 0) + (stars >= 4 ? 1 : 0);
}

/** Три предложения дня. dayStart — полночь UTC этого дня. */
export function genOffers(code: string, day: string, dayStart: number, stars: number, menu: DrinkId[]): Order[] {
  const rnd = mulberry32(hashString(`${code}:orders:${day}`));
  const pickW = <T,>(items: [T, number][]): T => {
    const total = items.reduce((a, [, w]) => a + w, 0);
    let r = rnd() * total;
    for (const [x, w] of items) if ((r -= w) <= 0) return x;
    return items[items.length - 1][0];
  };
  const pool = DRINK_LIST.filter((d) => inSeason(d.id, dayStart + DAY / 2));
  const inMenu = pool.filter((d) => menu.includes(d.id));
  const offers: Order[] = [];
  const usedClients = new Set<ClientId>();
  for (let k = 0; k < CONFIG.orderOffers; k++) {
    const big = stars >= 3 && k === CONFIG.orderOffers - 1 && rnd() < 0.5;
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
      const milk: MilkKind = dr.recipe.dairy && rnd() < 0.25 ? ALT[Math.floor(rnd() * ALT.length) % ALT.length] : 'regular';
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

// ---------- звёзды заведения ----------

export interface StarReq {
  rating: number;
  /** Минимальный уровень всех слотов кофейни и отдельно — кофемашины. */
  allSlots: number;
  machine: number;
  drinks: number;
  orders: number;
  big: number;
  hall: number;
  cost: number;
}

/** Требования к звезде n+1 (индекс n). */
export const STAR_REQS: StarReq[] = [
  { rating: 3.5, allSlots: 1, machine: 1, drinks: 6, orders: 1, big: 0, hall: 0, cost: 500 },
  { rating: 3.8, allSlots: 1, machine: 2, drinks: 10, orders: 3, big: 0, hall: 3, cost: 1000 },
  { rating: 4.1, allSlots: 2, machine: 2, drinks: 14, orders: 6, big: 0, hall: 6, cost: 2000 },
  { rating: 4.4, allSlots: 3, machine: 3, drinks: 20, orders: 10, big: 1, hall: 9, cost: 3500 },
  { rating: 4.6, allSlots: 3, machine: 3, drinks: 25, orders: 15, big: 2, hall: HALL_ORDER.length, cost: 6000 },
];
export const STARS_MAX = STAR_REQS.length;

export type StarCheckKey = 'rating' | 'slots' | 'machine' | 'drinks' | 'orders' | 'big' | 'hall';
export interface StarCheck {
  key: StarCheckKey;
  have: number;
  need: number;
  ok: boolean;
}

export interface StarInput {
  rating: number | null;
  levels: Record<CafeSlot, number>;
  menu: number;
  orders: number;
  big: number;
  hall: number;
}

export function starChecks(next: number, x: StarInput): StarCheck[] {
  const r = STAR_REQS[next];
  if (!r) return [];
  const lv = Object.values(x.levels);
  const minLv = lv.length ? Math.min(...lv) : 1;
  const out: StarCheck[] = [
    { key: 'rating', have: x.rating ?? 0, need: r.rating, ok: (x.rating ?? 0) >= r.rating },
    { key: 'drinks', have: x.menu, need: r.drinks, ok: x.menu >= r.drinks },
    { key: 'orders', have: x.orders, need: r.orders, ok: x.orders >= r.orders },
  ];
  if (r.machine > 1) out.push({ key: 'machine', have: x.levels.machine ?? 1, need: r.machine, ok: (x.levels.machine ?? 1) >= r.machine });
  if (r.allSlots > 1) out.push({ key: 'slots', have: minLv, need: r.allSlots, ok: minLv >= r.allSlots });
  if (r.big > 0) out.push({ key: 'big', have: x.big, need: r.big, ok: x.big >= r.big });
  if (r.hall > 0) out.push({ key: 'hall', have: x.hall, need: r.hall, ok: x.hall >= r.hall });
  return out;
}
