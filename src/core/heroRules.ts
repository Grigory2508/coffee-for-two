// Команды героя, которые не требуют кофейни: покупки, инвентарь, дом, питомец, сундучки, Кубок.
import { AVATARS, PET_SKINS, cleanHeroName, heroLevel, migrateHero, petNow, type HeroCommand, type HeroResult, type HeroState } from './hero.ts';
import { CONSUMABLES, GEAR_SLOTS, HERO_INV_CAP, invAdd, invTake, itemDef, sellPrice } from './items.ts';
import { CONFIG, ROOM_SLOTS } from './content.ts';
import { GameError } from './types.ts';
import { openChest, restoreStreak } from './chests.ts';
import { CUP_COOLDOWN, CUP_DURATION, CUP_GROUP, CUP_GUESTS, cupPlan, cupReward, cupScore, cupTable, cupWeek, rollLeague } from './cup.ts';
import { hashString } from './rng.ts';

/** Запас на приход гостей и отправку результата. */
const CUP_GRACE = 5 * 60_000;

/** Новая неделя: лига по итогам прошлой, лучшие результаты обнуляются. */
export function rollWeek(h: HeroState, at: number) {
  const w = cupWeek(at);
  if (h.cup.week === w) return;
  if (h.cup.week) h.cup.league = rollLeague(h.cup.league, h.cup.best);
  h.cup.best = [];
  h.cup.week = w;
}

/** Что герой может купить сам: вещи для дома и для подарка кофейне (зал, комната отдыха). */
export function heroCanBuy(id: string): boolean {
  const d = itemDef(id);
  if (!d || d.price <= 0) return false;
  // Расходники — только из сундучков
  return d.kind !== 'consumable' && d.place.some((p) => p === 'home' || p === 'rest' || p === 'hall' || p === 'hero');
}

export const HOME_SLOTS: string[] = ROOM_SLOTS.bedroom;
/** Чаевые соседней кофейне из личного кошелька. */
export const TIP_AMOUNT = 20;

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
    case 'heroRename': {
      const name = cleanHeroName(cmd.name);
      if (!name) throw new GameError('bad_name');
      h.name = name;
      break;
    }
    case 'heroAvatar': {
      const n = Math.floor(Number(cmd.n));
      if (!(n >= 0 && n <= AVATARS)) throw new GameError('bad_command');
      h.avatar = n;
      break;
    }
    case 'heroLike':
    case 'heroTip': {
      const code = String(cmd.code ?? '').slice(0, 16);
      if (!code) throw new GameError('bad_command');
      if (h.cafes.some((c) => c.code === code && !c.to)) throw new GameError('own_cafe');
      const day = new Date(at).toISOString().slice(0, 10);
      if (h.social?.day !== day) h.social = { day, liked: [], tipped: [] };
      const list = cmd.type === 'heroLike' ? h.social.liked : h.social.tipped;
      if (list.includes(code)) throw new GameError('already_today');
      if (cmd.type === 'heroTip') {
        requireWallet(h, TIP_AMOUNT);
        h.wallet -= TIP_AMOUNT;
      }
      list.push(code);
      break;
    }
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
    case 'adoptPet': {
      if (h.pet) throw new GameError('owned');
      const name = String(cmd.name ?? '').trim().slice(0, 20);
      if (!name) throw new GameError('bad_name');
      requireWallet(h, CONFIG.heroPetCost);
      h.wallet -= CONFIG.heroPetCost;
      const skin = Math.max(0, Math.min(PET_SKINS - 1, Math.floor(Number(cmd.skin) || 0)));
      h.pet = { kind: cmd.kind === 'dog' ? 'dog' : 'cat', skin, name, hunger: 80, mood: 80, updatedAt: at, pettedAt: 0, adoptedAt: at };
      break;
    }
    case 'feedPet': {
      if (!h.pet) throw new GameError('no_pet');
      requireWallet(h, CONFIG.heroPetFoodCost);
      h.wallet -= CONFIG.heroPetFoodCost;
      const p = petNow(h.pet, at);
      p.hunger = Math.min(100, p.hunger + 50);
      p.mood = Math.min(100, p.mood + 5);
      h.pet = p;
      break;
    }
    case 'petPet': {
      if (!h.pet) throw new GameError('no_pet');
      if (at - h.pet.pettedAt < CONFIG.catPetCooldownMs) throw new GameError('cooldown', { at: h.pet.pettedAt + CONFIG.catPetCooldownMs });
      const p = petNow(h.pet, at);
      p.mood = Math.min(100, p.mood + 20);
      p.pettedAt = at;
      h.pet = p;
      break;
    }
    case 'heroEquip': {
      const it = h.inv.find((x) => x.uid === cmd.uid);
      const d = it && itemDef(it.id);
      if (!it || !d) throw new GameError('no_item');
      if (d.kind !== 'gear' || !GEAR_SLOTS[d.slot]) throw new GameError('bad_slot');
      if (d.req?.hero && heroLevel(h) < d.req.hero) throw new GameError('hero_level');
      h.equip[d.slot] = it.uid;
      break;
    }
    case 'heroUnequip':
      delete h.equip[cmd.slot];
      break;
    case 'heroUse': {
      const it = h.inv.find((x) => x.uid === cmd.uid);
      const c = it && CONSUMABLES[it.id];
      if (!it || !c) throw new GameError('no_item');
      if (!c.buff) throw new GameError('use_in_cafe');
      if (h.buff) throw new GameError('buff_active');
      invTake(h, it.uid);
      h.buff = { id: it.id };
      break;
    }
    case 'openChest': {
      const rw = openChest(h, at);
      r.reward = { money: rw.money, items: rw.items, gems: rw.gems, day: rw.day };
      break;
    }
    case 'restoreStreak':
      // adProof проверяет сервер (просмотр рекламы); здесь — только правила серии
      restoreStreak(h, at);
      break;
    case 'cupStart': {
      rollWeek(h, at);
      const a = h.cup.active;
      if (a && at < a.startedAt + CUP_DURATION + CUP_GRACE) {
        // Попытка уже идёт (перезагрузка) — продолжаем ту же смену
        r.cup = { seed: a.seed, startedAt: a.startedAt, league: h.cup.league, group: a.group };
        break;
      }
      if (a) {
        // Начатая и брошенная попытка сгорает
        h.cup.nextAt = a.startedAt + CUP_COOLDOWN;
        delete h.cup.active;
      }
      if (at < h.cup.nextAt) throw new GameError('cup_cooldown', { at: h.cup.nextAt });
      const seed = Number.isInteger(cmd.seed) ? (cmd.seed as number) : hashString(`${h.id}:${at}:cup`);
      h.cup.active = { group: cmd.group ?? 'local', seed, startedAt: at };
      r.cup = { seed, startedAt: at, league: h.cup.league, group: h.cup.active.group };
      break;
    }
    case 'cupFinish': {
      const a = h.cup.active;
      if (!a) throw new GameError('no_cup');
      delete h.cup.active;
      h.cup.nextAt = a.startedAt + CUP_COOLDOWN;
      const late = at > a.startedAt + CUP_DURATION + CUP_GRACE;
      const plan = cupPlan(a.seed, a.startedAt);
      const sc = late ? { score: 0, served: 0, wrong: 0, left: CUP_GUESTS, ok: false } : cupScore(plan, cmd.log);
      const rivals = (cmd.rivals ?? []).filter((x) => x.id !== h.id);
      const table = cupTable(a.seed, h.cup.league, [...rivals, { id: h.id, name: h.name, score: sc.score, avatar: h.avatar, cafe: h.cafes.find((c) => !c.to)?.name }]);
      const place = table.findIndex((x) => x.id === h.id) + 1;
      const money = cupReward(place, h.cup.league);
      h.wallet += money;
      h.cup.best = [...h.cup.best, sc.score].sort((x, y) => y - x).slice(0, 5);
      r.reward = { money, place, of: CUP_GROUP };
      r.cup = { seed: a.seed, startedAt: a.startedAt, league: h.cup.league, group: a.group, ...sc, table };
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
