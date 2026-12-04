// Команды героя, которые не требуют кофейни: покупки, инвентарь, дом, питомец, сундучки, Кубок.
import { heroLevel, migrateHero, type HeroCommand, type HeroResult, type HeroState } from './hero.ts';
import { HERO_INV_CAP, invAdd, invTake, itemDef, sellPrice } from './items.ts';
import { ROOM_SLOTS } from './content.ts';
import { GameError } from './types.ts';

/** Что герой может купить сам: вещи для дома и для подарка кофейне (зал, комната отдыха). */
export function heroCanBuy(id: string): boolean {
  const d = itemDef(id);
  if (!d || d.price <= 0) return false;
  return d.place.some((p) => p === 'home' || p === 'rest' || p === 'hall' || p === 'hero') || d.kind === 'consumable';
}

export const HOME_SLOTS: string[] = ROOM_SLOTS.bedroom;

function requireWallet(h: HeroState, n: number) {
  if (h.wallet < n) throw new GameError('no_wallet');
}

/** Предмет занят: стоит в доме или надет. */
export function isInUse(h: HeroState, uid: string): boolean {
  return Object.values(h.home).includes(uid) || Object.values(h.equip).includes(uid);
}

export function applyHero(h0: HeroState, cmd: HeroCommand, at: number): HeroResult {
  const h = migrateHero(structuredClone(h0));
  const r: HeroResult = { hero: h };
  switch (cmd.type) {
    case 'heroRename':
      h.name = String(cmd.name).slice(0, 24) || h.name;
      break;
    case 'heroBuy': {
      const d = itemDef(cmd.id);
      if (!d || !heroCanBuy(cmd.id)) throw new GameError('bad_item');
      if (d.req?.hero && heroLevel(h) < d.req.hero) throw new GameError('hero_level');
      if (!d.stack && d.place.includes('home') && h.inv.some((x) => x.id === d.id)) throw new GameError('owned');
      requireWallet(h, d.price);
      const st = invAdd(h, d.id, 1, HERO_INV_CAP);
      h.wallet -= d.price;
      // Мебель для дома сразу встаёт на место (как раньше в квартире)
      if (d.place.includes('home') && HOME_SLOTS.includes(d.slot)) h.home[d.slot] = st.uid;
      break;
    }
    case 'heroSell': {
      const it = h.inv.find((x) => x.uid === cmd.uid);
      if (!it) throw new GameError('no_item');
      if (isInUse(h, it.uid)) throw new GameError('item_placed');
      const price = sellPrice(it.id);
      invTake(h, it.uid);
      h.wallet += price;
      r.reward = { money: price };
      break;
    }
    case 'heroPlace': {
      const it = h.inv.find((x) => x.uid === cmd.uid);
      const d = it && itemDef(it.id);
      if (!it || !d) throw new GameError('no_item');
      if (!d.place.includes('home') || d.slot !== cmd.slot || !HOME_SLOTS.includes(cmd.slot)) throw new GameError('bad_slot');
      for (const [k, v] of Object.entries(h.home)) if (v === it.uid) delete h.home[k];
      h.home[cmd.slot] = it.uid; // прежний предмет слота возвращается в инвентарь сам
      break;
    }
    case 'heroUnplace':
      delete h.home[cmd.slot];
      break;
    default:
      throw new GameError('bad_command');
  }
  r.hero.updatedAt = at;
  return r;
}
