import { describe, expect, it } from 'vitest';
import { CONFIG, DECOR_BY_ID, DRINKS, WALLPAPERS, defaultWallpaper, inSeason, type Role } from './content';
import { cupDiff, expectedCup, nextStep } from './assembly';
import { advance, availableMoney, teamMax, guestPrice, apply, createCafe, homeEffects, digestFor, energyNow, happyRatingMult, vitalsNow, freeRoles, getPlayer, guestsPerShift, makeShiftPlan, migrate, waveArrivals, shiftSegments, NPC_ID, npcCoveredRoles, rating, roleCount, slotEffects, todayMenu, weekId } from './engine';
import type { CafeState, Command, GuestResult } from './types';
import { LEVELS, drinkLevel, examDrinks } from './orders';

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0); // понедельник
const H = 3600_000;

function fresh(role: Role = 'barista'): CafeState {
  return createCafe({ code: 'TEST1', owner: { id: 'a', name: 'Аня' }, role, npcName: 'Артур', cafeName: 'Тест', now: T0 });
}

/** Кофейня высшего уровня — для проверок команды (лимит людей растёт с уровнем). */
function big(role: Role = 'barista'): CafeState {
  const s = fresh(role);
  s.level = 5;
  return s;
}

function run(s: CafeState, actor: string, cmd: Command, at: number) {
  return apply(s, { actor, cmd, at });
}

/** Заявка + одобрение всеми текущими сотрудниками. */
function join(s: CafeState, id = 'b', at = T0, role?: Role) {
  const free = freeRoles(s);
  const r: Role = role ?? (free.includes('manager') && roleCount(s, 'manager') === 0 ? 'manager' : free.includes('barista') && roleCount(s, 'barista') === 0 ? 'barista' : free[0]);
  s = run(s, id, { type: 'apply', player: { id, name: id.toUpperCase() }, key: s.inviteKey, role: r }, at).state;
  for (const h of s.players.filter((p) => !p.isNpc)) s = run(s, h.id, { type: 'approveApplication', id }, at).state;
  return s;
}

function perfectShift(s: CafeState, actor: string, at: number) {
  const started = run(s, actor, { type: 'startShift' }, at);
  const plan = started.shiftPlan!;
  const results: GuestResult[] = plan.guests.map((_, i) => ({ i, outcome: 'served', waitMs: 1000 }));
  return run(started.state, actor, { type: 'finishShift', results, cleanliness: 1 }, at + 60_000);
}

describe('создание и вступление', () => {
  it('создатель выбирает роль, NPC получает вторую', () => {
    const s = fresh('manager');
    expect(getPlayer(s, 'a')!.role).toBe('manager');
    expect(getPlayer(s, NPC_ID)!.role).toBe('barista');
    expect(s.ownerId).toBe('a');
  });

  it('новичок попадает в команду, только когда одобрили все', () => {
    let s = join(big('barista'), 'b'); // b — менеджер, сосед ушёл
    expect(getPlayer(s, 'b')!.role).toBe('manager');
    expect(s.players.some((p) => p.isNpc)).toBe(false);
    s = run(s, 'c', { type: 'apply', player: { id: 'c', name: 'C' }, key: s.inviteKey, role: 'barista' }, T0).state;
    expect(getPlayer(s, 'c')).toBeUndefined();
    s = run(s, 'a', { type: 'approveApplication', id: 'c' }, T0).state;
    expect(getPlayer(s, 'c')).toBeUndefined(); // b ещё не одобрил
    s = run(s, 'b', { type: 'approveApplication', id: 'c' }, T0).state;
    expect(getPlayer(s, 'c')!.role).toBe('barista');
  });

  it('один отказ снимает заявку; заявка сгорает через 48 ч', () => {
    let s = join(big('barista'));
    s = run(s, 'c', { type: 'apply', player: { id: 'c', name: 'C' }, key: s.inviteKey, role: 'barista' }, T0).state;
    s = run(s, 'b', { type: 'rejectApplication', id: 'c' }, T0).state;
    expect(s.applications).toHaveLength(0);
    s = run(s, 'd', { type: 'apply', player: { id: 'd', name: 'D' }, key: s.inviteKey, role: 'barista' }, T0).state;
    s = run(s, 'a', { type: 'seen' }, T0 + 49 * H).state;
    expect(s.applications).toHaveLength(0);
  });

  it('лимиты: команда растёт с уровнем (2 → 6), до 2 менеджеров', () => {
    expect(() => join(fresh('barista'), 'b', T0, 'manager')).not.toThrow();
    expect(() => join(join(fresh('barista'), 'b', T0, 'manager'), 'c', T0, 'barista')).toThrow('cafe_full');
    let s = join(big('barista'), 'b', T0, 'manager');
    s = join(s, 'c', T0, 'manager');
    expect(() => run(s, 'd', { type: 'apply', player: { id: 'd', name: 'D' }, key: s.inviteKey, role: 'manager' }, T0)).toThrow('role_full');
    s = join(s, 'd', T0, 'barista');
    s = join(s, 'e', T0, 'barista');
    s = join(s, 'g', T0, 'barista');
    expect(s.players.filter((p) => !p.isNpc)).toHaveLength(6);
    expect(() => run(s, 'f', { type: 'apply', player: { id: 'f', name: 'F' }, key: s.inviteKey, role: 'barista' }, T0)).toThrow('cafe_full');
    expect(freeRoles(s)).toEqual([]);
  });

  it('без верного ключа приглашения заявку не подать', () => {
    expect(() => run(fresh(), 'b', { type: 'apply', player: { id: 'b', name: 'B' }, key: 'WRONG', role: 'manager' }, T0)).toThrow('invite_expired');
  });

  it('посторонний не может отдавать команды', () => {
    expect(() => run(fresh(), 'x', { type: 'startShift' }, T0)).toThrow('not_member');
  });
});

describe('касса, кабинет, смена роли', () => {
  it('касса одна: пока один бариста на смене, второй не может встать', () => {
    let s = join(join(big('barista')), 'c', T0, 'barista');
    s = run(s, 'a', { type: 'startShift' }, T0).state;
    expect(() => run(s, 'c', { type: 'startShift' }, T0 + 1000)).toThrow('counter_busy');
    // смена кончилась — касса свободна
    expect(run(s, 'c', { type: 'startShift' }, T0 + CONFIG.shiftMaxMs + 61_000).shiftPlan).toBeTruthy();
  });

  it('кабинет один: второй менеджер ждёт 3 минуты или выхода первого', () => {
    let s = join(join(big('barista')), 'c', T0, 'manager'); // b и c — менеджеры
    s = run(s, 'b', { type: 'enterOffice' }, T0).state;
    expect(() => run(s, 'c', { type: 'enterOffice' }, T0 + 1000)).toThrow('office_busy');
    expect(() => run(s, 'c', { type: 'unlockDrink', id: 'latte' }, T0 + 1000)).toThrow('office_busy');
    s = run(s, 'b', { type: 'leaveOffice' }, T0 + 2000).state;
    s = run(s, 'c', { type: 'enterOffice' }, T0 + 3000).state;
    expect(s.office!.by).toBe('c');
    expect(() => run(s, 'b', { type: 'enterOffice' }, T0 + 4000)).toThrow('office_busy');
    expect(run(s, 'b', { type: 'enterOffice' }, T0 + 3000 + CONFIG.officeHoldMs + 1).state.office!.by).toBe('b');
  });

  it('смена роли: можно в свободную, нельзя оставить роль без людей', () => {
    let s = join(big('barista')); // a — бариста, b — менеджер
    expect(() => run(s, 'a', { type: 'switchRole', role: 'manager' }, T0)).toThrow('last_in_role');
    s = join(s, 'c', T0, 'barista');
    s = run(s, 'a', { type: 'switchRole', role: 'manager' }, T0).state;
    expect(getPlayer(s, 'a')!.role).toBe('manager');
    s = join(s, 'd', T0, 'barista');
    // менеджеров уже двое (a, b) — третий нельзя
    expect(() => run(s, 'd', { type: 'switchRole', role: 'manager' }, T0)).toThrow('role_full');
  });

  it('один в кофейне меняет роль сам — сосед занимает освободившуюся', () => {
    const s = run(fresh('barista'), 'a', { type: 'switchRole', role: 'manager' }, T0).state;
    expect(getPlayer(s, 'a')!.role).toBe('manager');
    expect(getPlayer(s, NPC_ID)!.role).toBe('barista');
  });
});

describe('роли', () => {
  it('бариста не может закупаться, управляющий не может работать за стойкой', () => {
    const s = join(fresh('barista'));
    expect(() => run(s, 'a', { type: 'supplyRun', items: { beans: 1 } }, T0)).toThrow('wrong_role');
    expect(() => run(s, 'a', { type: 'unlockDrink', id: 'latte' }, T0)).toThrow('wrong_role');
    expect(() => run(s, 'b', { type: 'startShift' }, T0)).toThrow('wrong_role');
    expect(() => run(s, 'a', { type: 'launchMarketing', id: 'flyers' }, T0)).toThrow('wrong_role');
  });

  it('обмен ролями только по согласию обоих', () => {
    let s = join(fresh('barista'));
    s = run(s, 'a', { type: 'proposeSwap' }, T0).state;
    expect(getPlayer(s, 'a')!.role).toBe('barista'); // ещё не поменялись
    expect(() => run(s, 'a', { type: 'acceptSwap' }, T0)).toThrow('no_swap'); // сам себе не подтвердит
    s = run(s, 'b', { type: 'acceptSwap' }, T0 + 1000).state;
    expect(getPlayer(s, 'a')!.role).toBe('manager');
    expect(getPlayer(s, 'b')!.role).toBe('barista');
    expect(s.swap).toBeNull();
  });

  it('предложение можно отклонить', () => {
    let s = join(fresh('barista'));
    s = run(s, 'a', { type: 'proposeSwap' }, T0).state;
    s = run(s, 'b', { type: 'declineSwap' }, T0).state;
    expect(s.swap).toBeNull();
    expect(getPlayer(s, 'a')!.role).toBe('barista');
  });

  it('с соседом-NPC роли меняются сразу', () => {
    const s = run(fresh('barista'), 'a', { type: 'proposeSwap' }, T0).state;
    expect(getPlayer(s, 'a')!.role).toBe('manager');
    expect(getPlayer(s, NPC_ID)!.role).toBe('barista');
  });

  it('нельзя меняться посреди смены', () => {
    let s = join(fresh('barista'));
    s = run(s, 'a', { type: 'startShift' }, T0).state;
    expect(() => run(s, 'b', { type: 'proposeSwap' }, T0)).toThrow('shift_in_progress');
  });
});

describe('силы', () => {
  it('смена баристы тратит силу, силы восстанавливаются', () => {
    let s = fresh('barista');
    for (let i = 0; i < 3; i++) s = perfectShift(s, 'a', T0 + i * 1000).state;
    const p = getPlayer(s, 'a')!;
    const now = T0 + 3000;
    expect(Math.round(energyNow(s, p, now).energy)).toBe(10);
    expect(() => run(s, 'a', { type: 'startShift' }, now)).toThrow('no_energy');
    // восстанавливается понемногу: N единиц в минуту
    const later = energyNow(s, p, now + 100 * 60_000).energy;
    expect(later).toBeCloseTo(10 + CONFIG.energyRegenPerMin * 100, 0);
  });

  it('у управляющего свои силы: поездка, расширение, реклама — по 1, меню бесплатно', () => {
    let s: CafeState = { ...fresh('manager'), money: 5000, level: 2 };
    s = run(s, 'a', { type: 'supplyRun', items: { beans: 1, syr_vanilla: 1 } }, T0).state;
    expect(s.stock.beans).toBe(40);
    expect(s.stock.syr_vanilla).toBe(10);
    s = run(s, 'a', { type: 'unlockDrink', id: 'latte' }, T0).state;
    expect(getPlayer(s, 'a')!.energy).toBe(80);
    s = run(s, 'a', { type: 'upgradeSlot', slot: 'vitrine' }, T0).state;
    s = run(s, 'a', { type: 'launchMarketing', id: 'flyers' }, T0).state;
    s = run(s, 'a', { type: 'supplyRun', items: { syr_caramel: 1 } }, T0).state;
    s = run(s, 'a', { type: 'supplyRun', items: { syr_caramel: 1 } }, T0).state;
    expect(getPlayer(s, 'a')!.energy).toBe(0);
    expect(() => run(s, 'a', { type: 'supplyRun', items: { milk_regular: 1 } }, T0)).toThrow('no_energy');
  });

  it('поездка упирается во вместимость склада и деньги', () => {
    const s = fresh('manager');
    expect(() => run(s, 'a', { type: 'supplyRun', items: { beans: 2 } }, T0)).toThrow('capacity');
    expect(() => run(s, 'a', { type: 'supplyRun', items: { syr_caramel: 4 } }, T0)).toThrow('no_money');
    expect(() => run(s, 'a', { type: 'supplyRun', items: {} }, T0)).toThrow('empty_order');
  });
});

describe('смена', () => {
  it('идеальная смена приносит деньги, тратит склад и даёт рейтинг', () => {
    const before = fresh();
    const { state, summary } = perfectShift(before, 'a', T0);
    expect(summary!.served).toBeGreaterThan(0);
    expect(state.money).toBeGreaterThan(before.money);
    expect(state.stock.beans).toBeLessThan(before.stock.beans);
    expect(rating(state)).toBeGreaterThan(3.5);
  });

  it('уборки больше нет: чистота от клиента не влияет на рейтинг', () => {
    const clean = perfectShift(fresh(), 'a', T0).state;
    const r = run(fresh(), 'a', { type: 'startShift' }, T0);
    const results = r.shiftPlan!.guests.map((_, i) => ({ i, outcome: 'served' as const, waitMs: 1000 }));
    const dirty = run(r.state, 'a', { type: 'finishShift', results, cleanliness: 0 }, T0 + 60_000).state;
    expect(rating(dirty)!).toBe(rating(clean)!);
  });

  it('реклама добавляет гостей и кончается через 3 смены', () => {
    let s = join(fresh('barista'));
    s = { ...run(s, 'b', { type: 'debugRefill' }, T0).state, money: 5000 };
    s = run(s, 'b', { type: 'launchMarketing', id: 'flyers' }, T0).state;
    const r = run(s, 'a', { type: 'startShift' }, T0);
    expect(guestsPerShift(r.state, T0) + 0).toBeGreaterThanOrEqual(guestsPerShift(fresh(), T0));
    expect(guestsPerShift(s, T0)).toBe(guestsPerShift(fresh(), T0) + 1);
    expect(r.state.marketing!.shiftsLeft).toBe(2);
  });

  it('зал: обставляет управляющий из бюджета, гости терпеливее и довольнее', () => {
    let s = join(fresh('barista'));
    s.money = 5000;
    expect(s.hall.placed).toMatchObject({ window1: 'window1-0', window2: 'window2-0', table1: 'table1-0' });
    const before = slotEffects(s);
    // бариста зал не обставляет
    expect(() => run(s, 'a', { type: 'buyHall', id: 'shelf-0' }, T0)).toThrow('wrong_role');
    s = run(s, 'b', { type: 'buyHall', id: 'shelf-0' }, T0).state;
    expect(s.money).toBe(5000 - 200);
    s.money = 5000;
    s = run(s, 'b', { type: 'buyHall', id: 'plant-2' }, T0).state;
    expect(s.money).toBe(5000 - 900);
    expect(s.hall.placed.plant).toBe('plant-2');
    expect(slotEffects(s).patienceMs - before.patienceMs).toBe(700 + 200); // полка + олива
    s = run(s, 'b', { type: 'placeHall', slot: 'plant', id: null }, T0).state;
    expect(s.hall.placed.plant).toBeUndefined();
    expect(() => run(s, 'b', { type: 'placeHall', slot: 'window1', id: null }, T0)).toThrow('bad_item');
    expect(() => run(s, 'b', { type: 'placeHall', slot: 'table2', id: 'table1-0' }, T0)).toThrow('bad_item');
    // обои и пол: первая поклейка платная, возврат к старым бесплатно
    s = run(s, 'b', { type: 'setHallWall', id: 'hw-brick' }, T0).state;
    expect(s.money).toBe(5000 - 900 - 900);
    s = run(s, 'b', { type: 'setHallWall', id: 'hw-latte' }, T0).state;
    s = run(s, 'b', { type: 'setHallWall', id: 'hw-brick' }, T0).state;
    expect(s.money).toBe(5000 - 900 - 900);
    s = run(s, 'b', { type: 'setHallFloor', id: 'hf-tile' }, T0).state;
    expect(slotEffects(s).satBonus - before.satBonus).toBeCloseTo(0.015 + 0.01 + 0.003, 5); // стены + пол + полка
  });

  it('миграция: старый декор у стойки переезжает в зал, непарное — деньгами', () => {
    const s = fresh() as CafeState & { hall?: unknown };
    delete (s as { hall?: unknown }).hall;
    (s as CafeState).cafeDecor = { owned: ['c-lamps', 'c-floorplant', 'c-hanging', 'c-succulent'], placed: { light: 'c-lamps', floor: 'c-floorplant', hanging: 'c-hanging' } };
    const money = s.money;
    const m = migrate(s as CafeState);
    expect(m.cafeDecor).toBeUndefined();
    expect(m.hall.owned).toEqual(expect.arrayContaining(['sconces-0', 'plant-1', 'window1-0', 'table1-0']));
    expect(m.hall.placed).toMatchObject({ sconces: 'sconces-0', plant: 'plant-1', table1: 'table1-0' });
    expect(m.money).toBe(money + 350 + 200);
    expect(m.hall.wall).toBe('hw-latte');
  });

  it('гость уходит, если не хватает продуктов', () => {
    let s = fresh();
    s = { ...s, stock: { ...s.stock, beans: 0, milk_regular: 0 } };
    const { summary } = perfectShift(s, 'a', T0);
    expect(summary!.served).toBe(0);
  });

  it('сборка по шагам: верный капучино, ошибка видна по шагу', () => {
    const exp = expectedCup({ order: 'cappuccino', milk: 'regular' });
    expect(cupDiff(exp, exp)).toEqual([]);
    expect(cupDiff({ ...exp, texture: 'thin' }, exp)).toEqual(['texture']);
    expect(cupDiff({ ...exp, vessel: 'paper' }, expectedCup({ order: 'cappuccino', milk: 'regular', takeaway: true }))).toEqual([]);
    // овсяное молоко — другая клетка сетки
    expect(cupDiff(exp, expectedCup({ order: 'cappuccino', milk: 'oat' }))).toEqual(['dairy']);
  });

  it('шаги пропускаются только по логике: лёд — не в керамику, текстура — только у горячего молока', () => {
    expect(nextStep({ vessel: 'small' }, 'vessel')).toBe('base');
    expect(nextStep({ vessel: 'tall' }, 'vessel')).toBe('ice');
    expect(nextStep({ vessel: 'tall', base: 'espresso', dairy: { kind: 'regular', type: 'cream', temp: 'hot' } }, 'dairy')).toBe('whip');
    expect(nextStep({ vessel: 'tall', base: 'espresso', dairy: { kind: 'regular', type: 'milk', temp: 'hot' } }, 'dairy')).toBe('texture');
    expect(nextStep({ vessel: 'tall', base: 'espresso' }, 'flavor')).toBe('dairy');
    expect(nextStep({ vessel: 'tall', base: 'espresso' }, 'dairy')).toBe('water');
    // холодный раф: стакан → лёд → эспрессо → вкус → холодные сливки → взбить
    expect(DRINKS.rafCoconut.recipe).toMatchObject({ ice: true, dairy: { type: 'cream', temp: 'cold' }, whip: true });
  });

  it('волны: в пиках гостей больше, все приходят до конца окна', () => {
    let k = 0;
    const rnd = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
    const segs = shiftSegments(() => 0.9);
    const times = waveArrivals(12, 84_000, segs, rnd);
    expect(times).toHaveLength(12);
    expect(times[0]).toBe(0);
    expect(Math.max(...times)).toBeLessThanOrEqual(84_000 * CONFIG.shiftLastArrival);
    const morning = times.filter((x) => x < 84_000 * CONFIG.shiftLastArrival * 0.2).length;
    const day = times.filter((x) => x >= 84_000 * CONFIG.shiftLastArrival * 0.2 && x < 84_000 * CONFIG.shiftLastArrival * 0.45).length;
    expect(morning).toBeGreaterThan(day);
  });

  it('гостей больше, когда меню покрывает больше аудиторий', () => {
    const s = fresh();
    const base = guestsPerShift(s, T0); // эспрессо, американо, капучино: чёрный + молочный
    expect(base).toBe(CONFIG.shiftBaseGuests + 1 + 2);
    const sweet = { ...s, menu: [...s.menu, 'rafClassic' as const], featured: [...s.featured, 'rafClassic' as const] };
    expect(guestsPerShift(sweet, T0)).toBe(base + 2);
    const plan = makeShiftPlan(s, 'a', T0);
    expect(plan.durationMs).toBeLessThanOrEqual(CONFIG.shiftMaxMs);
    expect(plan.guests.length + plan.walkouts!.noDrink + plan.walkouts!.noMilk).toBe(base);
    for (const g of plan.guests) expect(s.menu).toContain(g.order);
  });

  it('сезонные рафы ставятся в меню дня только в свой сезон', () => {
    expect(inSeason('rafPumpkin', Date.UTC(2026, 10, 5))).toBe(true);
    expect(inSeason('rafGingerbread', Date.UTC(2026, 10, 5))).toBe(false);
    let s: CafeState = { ...big('manager'), money: 5000 };
    s = run(s, 'a', { type: 'unlockDrink', id: 'rafGingerbread' }, T0).state;
    expect(s.featured).toContain('rafGingerbread');
    expect(todayMenu(s, T0)).not.toContain('rafGingerbread');
  });

  it('витрина держит ограниченное число видов десертов, десерт лежит сутки', () => {
    let s: CafeState = { ...fresh('manager'), money: 20000 };
    s = run(s, 'a', { type: 'supplyRun', items: { ds_croissant: 1, ds_eclair: 1, ds_muffin: 1, ds_cookie: 1 } }, T0).state;
    expect(() => run(s, 'a', { type: 'supplyRun', items: { ds_brownie: 1 } }, T0)).toThrow('vitrine_full');
    s = run(s, 'a', { type: 'seen' }, T0 + 25 * H).state;
    expect(s.stock.ds_croissant).toBe(0);
    expect(s.log.some((e) => e.kind === 'desserts_expired')).toBe(true);
  });
});

describe('напарник: NPC, замена, выход', () => {
  it('пока места свободно, сосед работает в свободной роли', () => {
    const s = run(fresh('barista'), 'a', { type: 'seen' }, T0 + 13 * H).state; // сосед — управляющий
    expect(s.log.some((e) => e.kind === 'npc_shift')).toBe(false);
    const s2 = run(fresh('manager'), 'a', { type: 'seen' }, T0 + 13 * H).state; // сосед — бариста
    expect(s2.log.filter((e) => e.kind === 'npc_shift')).toHaveLength(2);
  });

  it('сосед подхватывает роль пропавшего на сутки напарника', () => {
    let s = join(fresh('barista'));
    expect(npcCoveredRoles(s, T0 + H)).toEqual([]);
    // Аня (бариста) действует, Боря (управляющий) пропал
    s = { ...s, money: 2000, stock: { ...s.stock, beans: 5, milk_regular: 5 } };
    for (let t = T0 + 6 * H; t <= T0 + 30 * H; t += 6 * H) s = run(s, 'a', { type: 'postNote', text: '.' }, t).state;
    expect(npcCoveredRoles(s, T0 + 30 * H)).toEqual(['manager']);
    expect(s.log.some((e) => e.kind === 'npc_cover')).toBe(true);
    expect(s.stock.beans).toBeGreaterThan(5);
  });

  it('создатель может убрать сотрудника; освободившуюся единственную роль занимает сосед', () => {
    let s = join(fresh('barista'));
    expect(() => run(s, 'b', { type: 'removeStaff', id: 'a' }, T0)).toThrow('owner_only');
    s = run(s, 'a', { type: 'removeStaff', id: 'b' }, T0).state;
    expect(getPlayer(s, 'b')).toBeUndefined();
    expect(getPlayer(s, NPC_ID)!.role).toBe('manager');
  });

  it('напарник может выйти, создатель — нет', () => {
    let s = join(fresh('barista'));
    expect(() => run(s, 'a', { type: 'leaveCafe' }, T0)).toThrow('owner_cannot_leave');
    s = run(s, 'b', { type: 'leaveCafe' }, T0).state;
    expect(getPlayer(s, 'b')).toBeUndefined();
    expect(s.players.some((p) => p.isNpc)).toBe(true);
  });
});

describe('ворота, квартира, кот', () => {
  it('комната отдыха (зал и кухня) открыта сразу, личные комнаты — взносами', () => {
    let s = join(fresh('barista'));
    const t = T0;
    expect(s.home.rooms.hall.open).toBe(true);
    expect(s.home.rooms.kitchen.open).toBe(true);
    expect(s.home.rooms['bed:a'].open).toBe(false);
    s = run(s, 'b', { type: 'adoptCat', name: 'Барсик' }, t).state;
    s = run(s, 'a', { type: 'feedCat' }, t).state;
    s = run(s, 'b', { type: 'buyDecor', id: 'plant-0' }, t).state;
    expect(s.home.rooms.hall.placed.plant).toBe('plant-0');
    expect(getPlayer(s, 'b')!.wallet).toBe(CONFIG.walletStart - DECOR_BY_ID['plant-0'].cost);
    // личную комнату может обставлять только хозяин
    s = run(s, 'a', { type: 'debugUnlockRoom' }, t).state;
    getPlayer(s, 'a')!.wallet = 1000;
    expect(() => run(s, 'b', { type: 'buyDecor', id: 'bed-0', room: 'bed:a' }, t)).toThrow('not_your_room');
    expect(() => run(s, 'a', { type: 'buyDecor', id: 'stove-0', room: 'bed:a' }, t)).toThrow('bad_item');
    s = run(s, 'a', { type: 'buyDecor', id: 'bed-0', room: 'bed:a' }, t).state;
    // бонус кровати — только хозяину
    expect(vitalsNow(s, getPlayer(s, 'a')!, t).restPerMin).toBeGreaterThan(vitalsNow(s, getPlayer(s, 'b')!, t).restPerMin);
  });

  it('обои: первый раз платно, потом переклеить бесплатно; дают уют', () => {
    let s = join(fresh('barista'));
    const t = T0;
    const paid = WALLPAPERS.find((w) => w.rooms.includes('hall') && w.id !== defaultWallpaper('hall'))!;
    getPlayer(s, 'a')!.wallet = 1000;
    const joy0 = homeEffects(s, 'a').joy;
    s = run(s, 'a', { type: 'setWallpaper', id: paid.id }, t).state;
    expect(s.home.rooms.hall.wallpaper).toBe(paid.id);
    expect(getPlayer(s, 'a')!.wallet).toBe(1000 - paid.cost);
    expect(homeEffects(s, 'a').joy).toBe(joy0 + paid.joy);
    s = run(s, 'a', { type: 'setWallpaper', id: defaultWallpaper('hall') }, t).state;
    s = run(s, 'a', { type: 'setWallpaper', id: paid.id }, t).state;
    expect(getPlayer(s, 'a')!.wallet).toBe(1000 - paid.cost);
    const kitchenOnly = WALLPAPERS.find((w) => !w.rooms.includes('hall'))!;
    expect(() => run(s, 'a', { type: 'setWallpaper', id: kitchenOnly.id }, t)).toThrow('bad_item');
  });

  it('зарплата: половина выручки поровну, остальное — в бюджет; перевод в бюджет', () => {
    let s = join(fresh('barista'));
    const before = s.money;
    const r = perfectShift(s, 'a', T0);
    const sum = r.summary!;
    expect(sum.salary).toBe(Math.floor((sum.earned * 0.5) / 2));
    expect(r.state.money - before).toBe(sum.earned - sum.salary * 2);
    expect(getPlayer(r.state, 'b')!.wallet).toBe(CONFIG.walletStart + sum.salary);
    s = run(r.state, 'b', { type: 'transferToBudget', amount: 50 }, T0 + 1).state;
    expect(s.money).toBe(r.state.money + 50);
    expect(() => run(s, 'b', { type: 'transferToBudget', amount: 99999 }, T0 + 1)).toThrow('no_wallet');
    expect(() => run(s, 'a', { type: 'supplyRun', items: { catFood: 1 } }, T0 + 1)).toThrow();
  });

  it('записки и подарки тратят бодрость и радуют получателя', () => {
    let s = join(fresh('barista'));
    getPlayer(s, 'b')!.happy = 40;
    s = run(s, 'a', { type: 'postNote', text: 'Привет!' }, T0).state;
    expect(getPlayer(s, 'a')!.energy).toBe(100 - CONFIG.noteEnergy);
    expect(getPlayer(s, 'b')!.happy).toBeCloseTo(40 + CONFIG.joyFromNote, 0);
    getPlayer(s, 'a')!.wallet = 1000;
    s = run(s, 'a', { type: 'sendGift', to: 'b', kind: 'gift' }, T0).state;
    s = run(s, 'a', { type: 'sendGift', to: 'b', kind: 'gift' }, T0).state;
    // дневной лимит радости
    expect(getPlayer(s, 'b')!.happy).toBeCloseTo(40 + CONFIG.socialJoyDailyCap, 0);
    expect(getPlayer(s, 'a')!.wallet).toBe(1000 - 2 * CONFIG.giftCost);
  });

  it('счастье сдвигает оценку гостей не больше чем на ±18%', () => {
    expect(happyRatingMult(100)).toBeCloseTo(1.18);
    expect(happyRatingMult(0)).toBeCloseTo(0.82);
    expect(happyRatingMult(50)).toBe(1);
  });
});

describe('сводка, неделя, миграция', () => {
  it('сводка показывает только чужие действия после последнего визита', () => {
    let s = join(fresh('barista'));
    s = run(s, 'a', { type: 'seen' }, T0 + 1000).state;
    s = run(s, 'b', { type: 'supplyRun', items: { syr_vanilla: 1 } }, T0 + 2000).state;
    s = run(s, 'a', { type: 'postNote', text: 'привет' }, T0 + 3000).state;
    expect(digestFor(s, 'a').map((e) => e.kind)).toEqual(['supply_run']);
  });

  it('новая неделя обнуляет очки', () => {
    let s = perfectShift(fresh(), 'a', T0).state;
    s = run(s, 'a', { type: 'seen' }, T0 + 8 * 24 * H).state;
    expect(s.week.points).toBe(0);
    expect(s.week.id).toBe(weekId(T0 + 8 * 24 * H));
  });

  it('старое сохранение без ролей получает роли', () => {
    const old = fresh() as unknown as Record<string, unknown>;
    delete old.ownerId;
    delete old.inviteKey;
    delete old.swap;
    (old.players as Record<string, unknown>[]).forEach((p) => {
      delete p.role;
      delete p.lastActionAt;
    });
    const m = migrate(old as unknown as CafeState);
    expect(m.players.map((p) => p.role)).toEqual(['barista', 'manager']);
    expect(m.ownerId).toBe('a');
    expect(m.inviteKey).toHaveLength(5);
  });
});

describe('меню дня', () => {
  it('открытый напиток попадает в меню дня, управляющий может его убрать и вернуть', () => {
    let s = createCafe({ code: 'MENU1', owner: { id: 'm', name: 'M' }, role: 'manager', npcName: 'N', cafeName: 'C', now: T0 });
    s.money = 5000;
    s = apply(s, { actor: 'm', at: T0 + 1, cmd: { type: 'unlockDrink', id: 'latte' } }).state;
    expect(s.featured).toContain('latte');
    s = apply(s, { actor: 'm', at: T0 + 2, cmd: { type: 'toggleFeatured', id: 'latte' } }).state;
    expect(s.featured).not.toContain('latte');
    expect(todayMenu(s)).toEqual(['espresso', 'americano', 'cappuccino']);
    s = apply(s, { actor: 'm', at: T0 + 3, cmd: { type: 'toggleFeatured', id: 'latte' } }).state;
    expect(s.featured).toContain('latte');
  });

  it('гости заказывают только из меню дня', () => {
    let s = createCafe({ code: 'MENU2', owner: { id: 'm', name: 'M' }, role: 'manager', npcName: 'N', cafeName: 'C', now: T0 });
    s = apply(s, { actor: 'm', at: T0 + 1, cmd: { type: 'toggleFeatured', id: 'espresso' } }).state;
    s = apply(s, { actor: 'm', at: T0 + 2, cmd: { type: 'toggleFeatured', id: 'americano' } }).state;
    expect(() => apply(s, { actor: 'm', at: T0 + 3, cmd: { type: 'toggleFeatured', id: 'cappuccino' } })).toThrow();
    expect(todayMenu(s)).toEqual(['cappuccino']);
  });

  it('старое сохранение получает меню дня', () => {
    const s = createCafe({ code: 'MENU3', owner: { id: 'm', name: 'M' }, role: 'manager', npcName: 'N', cafeName: 'C', now: T0 });
    delete (s as Partial<typeof s>).featured;
    expect(migrate(s).featured).toEqual(['espresso', 'americano', 'cappuccino']);
  });
});

describe('с собой', () => {
  it('часть гостей берёт с собой, постоянные — всегда здесь', () => {
    let s = fresh();
    let away = 0;
    let total = 0;
    for (let k = 0; k < 6; k++) {
      const r = run(s, 'a', { type: 'startShift' }, T0 + k * 10);
      const plan = r.shiftPlan!;
      for (const g of plan.guests) {
        total++;
        if (g.takeaway) away++;
        if (g.regular) expect(g.takeaway).toBe(false);
      }
      s = run(r.state, 'a', { type: 'abandonShift' }, T0 + k * 10 + 1).state;
      getPlayer(s, 'a')!.energy = 100;
    }
    expect(away).toBeGreaterThan(0);
    expect(away).toBeLessThan(total);
  });

  it('гость с собой тратит стакан, без стаканов уходит', () => {
    const s = fresh();
    const r = run(s, 'a', { type: 'startShift' }, T0);
    const plan = r.shiftPlan!;
    plan.guests.forEach((g, i) => (g.takeaway = i === 0));
    const before = r.state.stock.cups;
    const done = run(r.state, 'a', { type: 'finishShift', results: plan.guests.map((_, i) => ({ i, outcome: 'served', waitMs: 1000 })), cleanliness: 1 }, T0 + 60_000);
    expect(done.state.stock.cups).toBe(before - 1);

    const s2 = fresh();
    s2.stock.cups = 0;
    const r2 = run(s2, 'a', { type: 'startShift' }, T0);
    r2.shiftPlan!.guests.forEach((g, i) => (g.takeaway = i === 0));
    const d2 = run(r2.state, 'a', { type: 'finishShift', results: r2.shiftPlan!.guests.map((_, i) => ({ i, outcome: 'served', waitMs: 1000 })), cleanliness: 1 }, T0 + 60_000);
    expect(d2.summary!.noStock).toBe(1);
  });
});

describe('вывеска и самоцветы', () => {
  it('любой предлагает, управляющий выставляет за самоцветы, одобряют все', () => {
    let s = join(fresh('barista')); // a — бариста, b — управляющий
    s = run(s, 'a', { type: 'proposeBrand', name: 'Тёплый угол', logo: { shape: 1, bg: 3, fg: 6, icon: 2, text: 'ту', frame: 2 } }, T0).state;
    const id = s.brands[0].id;
    expect(s.brands[0].logo.text).toBe('ТУ');
    expect(() => run(s, 'a', { type: 'submitBrand', id }, T0)).toThrow('wrong_role');
    getPlayer(s, 'b')!.gems = CONFIG.brandCost;
    s = run(s, 'b', { type: 'submitBrand', id }, T0).state;
    expect(getPlayer(s, 'b')!.gems).toBe(0);
    expect(s.name).not.toBe('Тёплый угол');
    s = run(s, 'a', { type: 'voteBrand', id, yes: true }, T0).state;
    expect(s.name).toBe('Тёплый угол');
    expect(s.logo.icon).toBe(2);
    expect(s.brands).toHaveLength(0);
  });

  it('если кто-то против — вывеска не меняется, самоцветы возвращаются', () => {
    let s = join(fresh('barista'));
    s = run(s, 'b', { type: 'proposeBrand', name: 'Другое', logo: s.logo }, T0).state;
    const id = s.brands[0].id;
    getPlayer(s, 'b')!.gems = 100;
    s = run(s, 'b', { type: 'submitBrand', id }, T0).state;
    s = run(s, 'a', { type: 'voteBrand', id, yes: false }, T0).state;
    expect(getPlayer(s, 'b')!.gems).toBe(100);
    expect(s.brands).toHaveLength(0);
  });

  it('брань в названии не проходит; самоцветы выдаёт только сервер', () => {
    const s = fresh();
    expect(() => run(s, 'a', { type: 'proposeBrand', name: 'Fuck cafe', logo: s.logo }, T0)).toThrow('bad_name');
    expect(() => run(s, 'a', { type: 'grantGems', player: 'a', amount: 999, ref: 'x' }, T0)).toThrow('forbidden');
    const g = apply(s, { actor: 'system', at: T0, cmd: { type: 'grantGems', player: 'a', amount: 60, ref: 'x' } });
    expect(getPlayer(g.state, 'a')!.gems).toBe(CONFIG.gemsStart + 60);
  });

  it('дневная цель: три дела по роли дают самоцветы, очки идут в день/неделю/всё время', () => {
    let s = fresh('barista');
    for (let i = 0; i < 3; i++) {
      s = run(s, 'a', { type: 'debugRefill' }, T0 + i * 1000).state;
      s = perfectShift(s, 'a', T0 + i * 1000).state;
    }
    const p = getPlayer(s, 'a')!;
    expect(p.gems).toBe(CONFIG.gemsStart + CONFIG.dailyGoalGems);
    expect(s.today.points).toBe(s.week.points);
    expect(s.stats.points).toBe(s.week.points);
    expect(p.points.all).toBe(s.week.points);
  });
});

describe('отладка', () => {
  it('открывает кухню и личные комнаты без взносов', () => {
    const s = fresh();
    expect(s.home.rooms['bed:a'].open).toBe(false);
    const r = run(s, 'a', { type: 'debugUnlockRoom' }, T0);
    expect(r.state.home.rooms.kitchen.open).toBe(true);
    expect(r.state.home.rooms['bed:a'].open).toBe(true);
  });
});

describe('уровни кофейни', () => {
  it('улучшаются по порядку до 3-го уровня, по 1⚡ и за деньги', () => {
    let s: CafeState = { ...fresh('manager'), money: 10000 };
    expect(s.levels.machine).toBe(1);
    expect(() => run(s, 'a', { type: 'upgradeSlot', slot: 'machine' }, T0)).toThrow('level_locked');
    s.level = 3;
    s = run(s, 'a', { type: 'upgradeSlot', slot: 'machine' }, T0).state;
    expect(s.levels.machine).toBe(2);
    expect(s.money).toBe(10000 - 800);
    s = run(s, 'a', { type: 'upgradeSlot', slot: 'machine' }, T0).state;
    expect(s.levels.machine).toBe(3);
    getPlayer(s, 'a')!.energy = 100;
    expect(() => run(s, 'a', { type: 'upgradeSlot', slot: 'machine' }, T0)).toThrow('owned');
  });

  it('десерты с витрины: гости берут их к напитку, выручка считается отдельно', () => {
    let s: CafeState = { ...fresh(), money: 20000 };
    s = { ...s, stock: { ...s.stock, ds_croissant: 8, ds_cheesecake: 8, ds_cookie: 8, ds_muffin: 8 } };
    const r = run(s, 'a', { type: 'startShift' }, T0);
    const withDessert = r.shiftPlan!.guests.filter((g) => g.dessert);
    expect(withDessert.length).toBeGreaterThan(0);
    const results = r.shiftPlan!.guests.map((_, i) => ({ i, outcome: 'served' as const, waitMs: 1000 }));
    const done = run(r.state, 'a', { type: 'finishShift', results, cleanliness: 1 }, T0 + 60_000);
    expect(done.summary!.desserts).toBe(withDessert.length);
    expect(done.summary!.pastry).toBeGreaterThan(0);
  });

  it('старый «Второй холодильник» становится складом 2, старое меню и склад переезжают', () => {
    const s = fresh() as CafeState & { stock: Record<string, number> };
    (s.upgrades as Record<string, boolean>).fridge = true;
    delete (s.levels as Partial<CafeState['levels']>).storage;
    delete (s.levels as Partial<CafeState['levels']>).fridge;
    s.stock = { beans: 10, milk: 30, syrup: 5, cocoa: 4, cups: 7, catFood: 2 } as never;
    s.menu = ['espresso', 'raf', 'icedLatte'] as never;
    const money = s.money;
    const m = migrate(s);
    expect(m.levels.storage).toBe(2);
    expect(m.levels.fridge).toBe(1);
    expect(m.stock.milk_regular).toBe(30);
    expect(m.stock.syr_vanilla).toBe(5);
    expect(m.stock.syr_chocolate).toBe(4);
    expect(m.menu).toEqual(['espresso', 'rafClassic']);
    expect(m.money).toBe(money + 450);
  });

  it('старые улучшения переезжают в уровни', () => {
    const s = fresh();
    delete (s as Partial<CafeState>).levels;
    (s.upgrades as Record<string, boolean>).machinePro = true;
    (s.upgrades as Record<string, boolean>).terrace = true;
    const m = migrate(s);
    expect(m.levels).toMatchObject({ machine: 2, vitrine: 1 });
    expect((m.upgrades as Record<string, boolean>).machinePro).toBeUndefined();
  });
});

describe('логотип: новые элементы', () => {
  it('принимает новые значки, украшения и шрифты, отбрасывает чужие значения', async () => {
    const { cleanLogo, LOGO_ICONS, LOGO_DECOS, LOGO_FONTS } = await import('./content');
    const ok = cleanLogo({ shape: 11, bg: 15, fg: 6, icon: LOGO_ICONS.length - 1, text: 'нм', frame: 5, font: 2, deco: LOGO_DECOS.length - 1 });
    expect(ok).toMatchObject({ shape: 11, bg: 15, icon: LOGO_ICONS.length - 1, frame: 5, font: 2, deco: LOGO_DECOS.length - 1, text: 'НМ' });
    const bad = cleanLogo({ icon: 999, font: LOGO_FONTS.length, deco: -1 } as never);
    expect(bad).toMatchObject({ icon: 0, font: 0, deco: 0 });
    // старые логотипы без новых полей остаются как были
    expect(cleanLogo({ shape: 0, bg: 0, fg: 6, icon: 8, text: '', frame: 1 })).toMatchObject({ icon: 8, font: 0, deco: 0 });
  });
});

describe('посуда', () => {
  it('новая кофейня — однотонные наборы на стойке', () => {
    const s = fresh('manager');
    expect(s.cups.active).toEqual({ small: 'solid', capCup: 'solid', tall: 'solid', paper: 'solid' });
    expect(s.cups.owned).toContain('capCup-solid');
  });

  it('управляющий покупает набор — он сразу на стойке; можно вернуть старый', () => {
    let s: CafeState = { ...fresh('manager'), money: 1000 };
    const energy = getPlayer(s, 'a')!.energy;
    s = run(s, 'a', { type: 'buyCups', vessel: 'capCup', design: 'dots' }, T0).state;
    expect(s.money).toBe(650);
    expect(s.cups.active.capCup).toBe('dots');
    expect(getPlayer(s, 'a')!.energy).toBe(energy);
    expect(() => run(s, 'a', { type: 'buyCups', vessel: 'capCup', design: 'dots' }, T0)).toThrow('owned');
    s = run(s, 'a', { type: 'setCups', vessel: 'capCup', design: 'solid' }, T0).state;
    expect(s.cups.active.capCup).toBe('solid');
    expect(() => run(s, 'a', { type: 'setCups', vessel: 'small', design: 'art' }, T0)).toThrow('bad_item');
  });

  it('бариста посуду не покупает', () => {
    const s: CafeState = { ...fresh('barista'), money: 1000 };
    expect(() => run(s, 'a', { type: 'buyCups', vessel: 'small', design: 'stripe' }, T0)).toThrow('wrong_role');
  });

  it('посуда не влияет на чаевые', () => {
    const base = fresh('barista');
    const plain = perfectShift(base, 'a', T0).summary!;
    const fancy0: CafeState = { ...base, cups: { owned: [], active: { small: 'art', capCup: 'art', tall: 'art', paper: 'art' } } };
    expect(perfectShift(fancy0, 'a', T0).summary!.tips).toBe(plain.tips);
  });

  it('миграция старого сохранения добавляет однотонную посуду', () => {
    const old = fresh() as Partial<CafeState>;
    delete old.cups;
    const m = migrate(old as CafeState);
    expect(m.cups.active.small).toBe('solid');
  });
});

describe('курьер', () => {
  it('в части смен приходит курьер с 2–4 одинаковыми позициями, платит за все', () => {
    let found = 0;
    for (let k = 0; k < 40; k++) {
      const s: CafeState = { ...fresh('barista'), stock: { ...fresh().stock, beans: 200, milk_regular: 200, cups: 200 } };
      const plan = run(s, 'a', { type: 'startShift' }, T0 + k * 7 * H).shiftPlan!;
      for (const g of plan.guests) {
        if (!g.count) continue;
        found += 1;
        expect(g.count).toBeGreaterThanOrEqual(2);
        expect(g.count).toBeLessThanOrEqual(4);
        expect(g.takeaway).toBe(true);
      }
      expect(plan.guests.filter((g) => g.count).length).toBeLessThanOrEqual(CONFIG.courierMax);
    }
    expect(found).toBeGreaterThan(0);
  });

  it('цена и расход склада курьера умножаются на количество', () => {
    const one = { order: 'americano', milk: 'regular', patienceMs: 1000, arriveMs: 0 } as const;
    expect(guestPrice({ ...one, count: 3 })).toBe(guestPrice({ ...one }) * 3);
  });
});

describe('заказы', () => {
  function team() {
    let s: CafeState = { ...fresh('manager'), money: 20000 };
    s = join(s, 'b', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    return s;
  }
  function acceptable(s: CafeState) {
    // откроем все напитки предложений, чтобы любое можно было принять
    const st = advance(s, T0);
    for (const o of st.orders.offers) for (const l of o.lines) if (l.drink && !s.menu.includes(l.drink)) s.menu.push(l.drink);
    return advance(s, T0).orders.offers[0];
  }

  it('каждый день три предложения, одинаковые на клиенте и сервере', () => {
    const s = team();
    const a = advance(s, T0).orders.offers;
    const b = advance(s, T0 + H).orders.offers;
    expect(a.length).toBe(CONFIG.orderOffers);
    expect(b.map((o) => o.id)).toEqual(a.map((o) => o.id));
    expect(advance(s, T0 + 25 * H).orders.offers[0].id).not.toBe(a[0].id);
  });

  it('без напитка в меню заказ не принять', () => {
    const s = team();
    s.menu = ['espresso'];
    const st = advance(s, T0);
    const o = st.orders.offers.find((x) => x.lines.some((l) => l.drink && l.drink !== 'espresso'));
    if (o) expect(() => run(s, 'a', { type: 'acceptOrder', id: o.id }, T0)).toThrow('order_menu');
  });

  it('заказ собирается партиями и закрывается наградой и репутацией', () => {
    let s = team();
    const o = acceptable(s);
    s = run(s, 'a', { type: 'acceptOrder', id: o.id }, T0).state;
    expect(s.orders.active.length).toBe(1);
    expect(() => run(s, 'a', { type: 'acceptOrder', id: s.orders.offers[0].id }, T0)).toThrow('order_slots');
    s = run(s, 'b', { type: 'startAssembly' }, T0).state;
    expect(() => run(s, 'b', { type: 'startShift' }, T0)).not.toThrow();
    const first = o.lines.map((l, i) => ({ line: i, n: Math.ceil(l.qty / 2) }));
    s = run(s, 'b', { type: 'shipBatch', id: o.id, items: first }, T0 + 1000).state;
    expect(s.orders.active[0].lines.reduce((a, l) => a + l.done, 0)).toBeGreaterThan(0);
    const money0 = s.money;
    const rest = s.orders.active[0].lines.map((l, i) => ({ line: i, n: l.qty - l.done }));
    const r = run(s, 'b', { type: 'shipBatch', id: o.id, items: rest }, T0 + 2 * H);
    expect(r.orderDone?.reward).toBe(o.reward);
    expect(r.state.orders.active.length).toBe(0);
    expect(r.state.orders.completed).toBe(1);
    expect(r.state.rep).toBe(o.rep);
    expect(r.state.money).toBeGreaterThan(money0);
  });

  it('пока один собирает заказ, другой не встанет за стойку', () => {
    let s = team();
    s.level = 2;
    s = join(s, 'c', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    const o = acceptable(s);
    s = run(s, 'a', { type: 'acceptOrder', id: o.id }, T0).state;
    s = run(s, 'b', { type: 'startAssembly' }, T0).state;
    expect(() => run(s, 'c', { type: 'startShift' }, T0 + 1000)).toThrow('counter_busy');
    s = run(s, 'b', { type: 'endAssembly' }, T0 + 2000).state;
    expect(() => run(s, 'c', { type: 'startShift' }, T0 + 3000)).not.toThrow();
  });

  it('просроченный заказ снимается и стоит репутации, денег не отнимает', () => {
    let s = team();
    s.rep = 3;
    const o = acceptable(s);
    s = run(s, 'a', { type: 'acceptOrder', id: o.id }, T0).state;
    const money = s.money;
    const later = advance(s, s.orders.active[0].deadline + 1000);
    expect(later.orders.active.length).toBe(0);
    expect(later.rep).toBe(2);
    expect(later.money).toBeGreaterThanOrEqual(money);
  });
});

describe('уровень кофейни и экзамен инспектора', () => {
  function ready(level = 1): CafeState {
    let s: CafeState = { ...fresh('manager'), money: 200000 };
    s = join(s, 'b', T0, 'barista');
    s.level = level;
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    s.ratingRecent = Array(30).fill(0.99);
    const exam = examDrinks(level);
    s.menu = [...new Set([...s.menu, ...exam])];
    s.featured = [...exam];
    return s;
  }

  it('экзаменационные напитки — три самых сложных напитка уровня', () => {
    expect(examDrinks(1)).toHaveLength(3);
    for (const d of examDrinks(2)) expect(drinkLevel(d)).toBe(2);
  });

  it('напиток выше уровня кофейни не открыть', () => {
    const s = { ...fresh('manager'), money: 20000 };
    expect(() => run(s, 'a', { type: 'unlockDrink', id: 'mocha' }, T0)).toThrow('level_locked');
  });

  it('без экзаменационных напитков в меню заявку не подать', () => {
    const s = ready();
    s.featured = [];
    expect(() => run(s, 'a', { type: 'requestLevelUp' }, T0)).toThrow('lvl_exam');
  });

  it('заявка замораживает деньги, инспектор приходит, идеальная смена поднимает уровень', () => {
    let s = ready();
    s = run(s, 'a', { type: 'requestLevelUp' }, T0).state;
    const cost = LEVELS[1].cost;
    expect(s.money).toBe(200000 - cost * 0.05);
    expect(availableMoney(s)).toBe(200000 - cost * 1.05);
    expect(() => run(s, 'a', { type: 'unlockDrink', id: 'doppio' }, T0)).not.toThrow();
    const guests0 = guestsPerShift(s, T0);
    const r = perfectShift(s, 'b', T0 + 1000);
    expect(r.summary!.inspection?.pass).toBe(true);
    expect(r.state.level).toBe(2);
    expect(r.state.money).toBeLessThan(s.money - cost + 10000);
    expect(r.state.levelUp.pending).toBeUndefined();
    expect(guestsPerShift(r.state, T0)).toBe(Math.min(CONFIG.shiftGuestCap + 1, guests0 + 1));
    expect(teamMax(r.state)).toBe(3);
  });

  it('ошибка в напитке инспектора — уровень прежний, деньги разморожены, повтор через сутки', () => {
    let s = ready();
    s = run(s, 'a', { type: 'requestLevelUp' }, T0).state;
    const money = s.money;
    const started = run(s, 'b', { type: 'startShift' }, T0 + 1000);
    const k = started.shiftPlan!.guests.findIndex((g) => g.inspector);
    expect(k).toBeGreaterThanOrEqual(0);
    expect(examDrinks(1)).toContain(started.shiftPlan!.guests[k].order);
    const results: GuestResult[] = started.shiftPlan!.guests.map((_, i) => ({ i, outcome: i === k ? 'wrong' : 'served', waitMs: 1000 }));
    const r = run(started.state, 'b', { type: 'finishShift', results, cleanliness: 1 }, T0 + 60_000);
    expect(r.summary!.inspection?.pass).toBe(false);
    expect(r.summary!.inspection?.reasons).toContain('drink');
    expect(r.state.level).toBe(1);
    expect(availableMoney(r.state)).toBe(r.state.money);
    expect(r.state.money).toBeGreaterThanOrEqual(money);
    expect(() => run(r.state, 'a', { type: 'requestLevelUp' }, T0 + 2 * H)).toThrow('lvl_retry');
  });

  it('провал всей смены — не пройти, даже если инспектор доволен', () => {
    let s = ready();
    s = run(s, 'a', { type: 'requestLevelUp' }, T0).state;
    const started = run(s, 'b', { type: 'startShift' }, T0 + 1000);
    const results: GuestResult[] = started.shiftPlan!.guests.map((g, i) => ({ i, outcome: g.inspector ? 'served' : 'left', waitMs: 1000 }));
    const r = run(started.state, 'b', { type: 'finishShift', results, cleanliness: 1 }, T0 + 60_000);
    expect(r.summary!.inspection?.reasons).toContain('rating');
    expect(r.state.level).toBe(1);
  });

  it('брошенная смена заявку не тратит', () => {
    let s = ready();
    s = run(s, 'a', { type: 'requestLevelUp' }, T0).state;
    s = run(s, 'b', { type: 'startShift' }, T0 + 1000).state;
    s = run(s, 'b', { type: 'abandonShift' }, T0 + 2000).state;
    expect(s.levelUp.pending).toBeTruthy();
  });

  it('перенос со звёзд: уровень вмещает всех сотрудников', () => {
    let s = big('manager');
    s = join(s, 'b', T0, 'barista');
    s = join(s, 'c', T0, 'barista');
    const old = s as Partial<CafeState>;
    delete old.level;
    old.stars = { n: 0 };
    const m = migrate(old as CafeState);
    expect(m.level).toBe(2); // трое не помещаются в 1-й уровень (2 человека)
  });
});

describe('герой', () => {
  it('кошелёк и опыт уходят в героя и остаются при уходе из кофейни', async () => {
    const { applyWithHero, newHero, walletOf } = await import('./hero');
    let s = join(fresh('manager'), 'b', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    let hb = newHero('b', 'B', T0);
    const started = applyWithHero(s, hb, { type: 'startShift' }, T0);
    s = started.res.state;
    hb = started.hero;
    const plan = started.res.shiftPlan!;
    const results: GuestResult[] = plan.guests.map((_, i) => ({ i, outcome: 'served', waitMs: 1000 }));
    const fin = applyWithHero(s, hb, { type: 'finishShift', results, cleanliness: 1 }, T0 + 60_000);
    s = fin.res.state;
    hb = fin.hero;
    expect(hb.wallet).toBeGreaterThan(0);
    expect(hb.xp.barista).toBeGreaterThan(0);
    expect(getPlayer(s, 'b')!.wallet).toBe(0);
    // управляющий получил свою долю — она ждёт его в кофейне, пока он не зайдёт
    const ha = newHero('a', 'A', T0);
    expect(walletOf(ha, s)).toBeGreaterThan(0);
    const before = hb.wallet;
    const left = applyWithHero(s, hb, { type: 'leaveCafe' }, T0 + 2 * H);
    expect(left.hero.wallet).toBe(before);
    expect(left.hero.cafes.some((c) => c.to)).toBe(true);
  });
});

describe('предметы и инвентари', () => {
  it('герой покупает мебель, ставит в дом, продаёт за половину; дом переезжает с героем', async () => {
    const { applyWithHero, newHero } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    let h = newHero('b', 'B', T0);
    h.wallet = 2000;
    h = applyHero(h, { type: 'heroBuy', id: 'bed-0' }, T0).hero;
    expect(h.wallet).toBe(2000 - 450);
    const bed = h.inv[0];
    h = applyHero(h, { type: 'heroPlace', uid: bed.uid, slot: 'bed' }, T0).hero;
    expect(h.home.bed).toBe(bed.uid);
    expect(() => applyHero(h, { type: 'heroSell', uid: bed.uid }, T0)).toThrow('item_placed');
    expect(() => applyHero(h, { type: 'heroPlace', uid: bed.uid, slot: 'desk' }, T0)).toThrow('bad_slot');
    // вступает в кофейню — кровать появляется в его комнате
    let s = join(fresh('manager'), 'b', T0, 'barista');
    let r = applyWithHero(s, h, { type: 'seen' }, T0);
    s = r.res.state;
    h = r.hero;
    expect(h.room).toBeTruthy();
    // покупка через кофейню (личный кошелёк) становится вещью героя
    s.home.rooms['bed:b'].open = true;
    h.room!.open = true;
    r = applyWithHero(s, h, { type: 'buyDecor', id: 'lamp-0', room: 'bed:b' }, T0 + 1000);
    s = r.res.state;
    h = r.hero;
    expect(h.inv.some((x) => x.id === 'lamp-0')).toBe(true);
    expect(Object.keys(h.home).sort()).toEqual(['bed', 'lamp']);
    // ушёл — дом с ним, в кофейне комнаты больше нет
    r = applyWithHero(s, h, { type: 'leaveCafe' }, T0 + 2000);
    expect(r.res.state.home.rooms['bed:b']).toBeUndefined();
    expect(r.hero.inv.length).toBe(2);
    // продажа за половину
    const lamp = r.hero.inv.find((x) => x.id === 'lamp-0')!;
    let h2 = applyHero(r.hero, { type: 'heroUnplace', slot: 'lamp' }, T0).hero;
    const w = h2.wallet;
    h2 = applyHero(h2, { type: 'heroSell', uid: lamp.uid }, T0).hero;
    expect(h2.wallet).toBe(w + 70);
  });

  it('подарок кофейне и продажа вещей кофейни управляющим', async () => {
    const { applyWithHero, newHero } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { cafeInventory } = await import('./engine');
    let s = join(fresh('manager'), 'b', T0, 'barista');
    let h = newHero('b', 'B', T0);
    h.wallet = 2000;
    h = applyHero(h, { type: 'heroBuy', id: 'plant-1' }, T0).hero; // растение для гостиной
    h = applyHero(h, { type: 'heroUnplace', slot: 'plant' }, T0).hero; // встало в дом — убираем
    const plant = h.inv[0];
    expect(() => run(s, 'b', { type: 'receiveItem', id: 'plant-1' } as never, T0)).not.toThrow(); // движок принимает…
    expect(() => applyWithHero(s, h, { type: 'receiveItem', id: 'plant-1' } as never, T0)).toThrow('bad_command'); // …но клиент прислать не может
    const r = applyWithHero(s, h, { type: 'giftItem', uid: plant.uid }, T0);
    s = r.res.state;
    expect(r.hero.inv.length).toBe(0);
    expect(s.home.rooms.hall.owned).toContain('plant-1');
    expect(cafeInventory(s)).toContain('plant-1');
    expect(() => run(s, 'b', { type: 'sellItem', id: 'plant-1' }, T0)).toThrow('wrong_role');
    const m = s.money;
    s = run(s, 'a', { type: 'sellItem', id: 'plant-1' }, T0).state;
    expect(s.money).toBe(m + Math.floor(200 * 0.5));
    expect(s.home.rooms.hall.owned).not.toContain('plant-1');
  });
});

describe('помещения и питомцы', () => {
  it('комната отдыха открыта сразу; питомец кофейни может быть собакой', () => {
    let s = join(fresh('manager'));
    expect(s.home.rooms.kitchen.open).toBe(true);
    s = run(s, 'a', { type: 'adoptCat', name: 'Бим', kind: 'dog' }, T0).state;
    expect(s.cat?.kind).toBe('dog');
  });

  it('свой питомец героя даёт бонус к уюту, без ухода бонус пропадает', async () => {
    const { applyWithHero, newHero, heroJoy } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { homeEffects } = await import('./engine');
    let s = join(fresh('manager'), 'b', T0, 'barista');
    let h = newHero('b', 'B', T0);
    h.wallet = 1000;
    const base = homeEffects(s, 'b').joyCap;
    h = applyHero(h, { type: 'adoptPet', kind: 'dog', skin: 2, name: 'Рекс' }, T0).hero;
    expect(h.wallet).toBe(500);
    expect(heroJoy(h, T0)).toBeGreaterThan(0);
    s = applyWithHero(s, h, { type: 'seen' }, T0).res.state;
    expect(homeEffects(s, 'b').joyCap).toBeGreaterThan(base);
    expect(heroJoy(h, T0 + 3 * 24 * H)).toBe(0); // три дня без корма
    expect(() => applyHero(h, { type: 'petPet' }, T0 + 1000)).not.toThrow();
  });
});

describe('снаряжение и бонусы', () => {
  it('снаряжение своей роли даёт бонусы с потолками, чужой роли — нет', async () => {
    const { applyWithHero, newHero, heroBonus } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { makeShiftPlan } = await import('./engine');
    let h = newHero('b', 'B', T0);
    h.wallet = 5000;
    h = applyHero(h, { type: 'heroBuy', id: 'gear:apron:0' }, T0).hero;
    h = applyHero(h, { type: 'heroBuy', id: 'gear:watch:0' }, T0).hero;
    h = applyHero(h, { type: 'heroBuy', id: 'gear:notebook:0' }, T0).hero;
    expect(() => applyHero(h, { type: 'heroBuy', id: 'gear:apron:2' }, T0)).toThrow('hero_level');
    for (const it of h.inv) h = applyHero(h, { type: 'heroEquip', uid: it.uid }, T0).hero;
    const b = heroBonus(h, 'barista');
    expect(b.tipPct).toBeCloseTo(0.03);
    expect(b.patienceMs).toBe(500);
    expect(b.discountPct).toBe(0);
    expect(heroBonus(h, 'manager').discountPct).toBeCloseTo(0.02);
    let s = join(fresh('manager'), 'b', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    const plain = makeShiftPlan(s, 'b', T0);
    s = applyWithHero(s, h, { type: 'seen' }, T0).res.state;
    const geared = makeShiftPlan(s, 'b', T0);
    expect(geared.tipBonus).toBeCloseTo((plain.tipBonus ?? 0) + 0.03);
    // нельзя продать надетое
    expect(() => applyHero(h, { type: 'heroSell', uid: h.inv[0].uid }, T0)).toThrow('item_placed');
  });
});

describe('сундучки и расходники', () => {
  it('серия растёт по дням, пропуск сбрасывает, реклама возвращает', async () => {
    const { newHero } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { streakStatus } = await import('./chests');
    const D = 24 * H;
    let h = newHero('b', 'B', T0);
    for (let d = 0; d < 3; d++) h = applyHero(h, { type: 'openChest' }, T0 + d * D).hero;
    expect(h.streak.day).toBe(3);
    expect(() => applyHero(h, { type: 'openChest' }, T0 + 2 * D + 1000)).toThrow('chest_opened');
    // пропустили день 4 — день 5 начинается заново, но серию можно вернуть
    const day5 = T0 + 4 * D;
    expect(streakStatus(h, day5)).toMatchObject({ opened: false, next: 1, restorable: 3 });
    h = applyHero(h, { type: 'restoreStreak', adProof: 'mock' }, day5).hero;
    expect(streakStatus(h, day5).next).toBe(4);
    h = applyHero(h, { type: 'openChest' }, day5).hero;
    expect(h.streak.day).toBe(4);
    // пропуск двух дней — уже не вернуть
    expect(streakStatus(h, day5 + 3 * D).restorable).toBe(0);
    // открыли первым днём, потом вернули — серия продолжится завтра
    const h2 = applyHero(applyHero(h, { type: 'openChest' }, day5 + 2 * D).hero, { type: 'restoreStreak', adProof: 'mock' }, day5 + 2 * D).hero;
    expect(h2.streak.day).toBe(5);
    expect(h.wallet).toBeGreaterThan(0);
  });

  it('бафф чаевых действует одну смену; энергетик пьётся в кофейне', async () => {
    const { applyWithHero, newHero, heroBonus } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { invAdd } = await import('./items');
    let h = newHero('b', 'B', T0);
    invAdd(h, 'con:tips', 2);
    invAdd(h, 'con:energy', 1);
    expect(h.inv.length).toBe(2);
    h = applyHero(h, { type: 'heroUse', uid: h.inv[0].uid }, T0).hero;
    expect(() => applyHero(h, { type: 'heroUse', uid: h.inv[0].uid }, T0)).toThrow('buff_active');
    expect(heroBonus(h, 'barista').tipPct).toBeCloseTo(0.5);
    let s = join(fresh('manager'), 'b', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    getPlayer(s, 'b')!.energy = 40;
    let r = applyWithHero(s, h, { type: 'useItem', uid: h.inv.find((x) => x.id === 'con:energy')!.uid }, T0);
    expect(getPlayer(r.res.state, 'b')!.energy).toBeCloseTo(70, 0);
    expect(() => applyWithHero(s, h, { type: 'drinkEnergy', amount: 30 }, T0)).toThrow('bad_command');
    s = r.res.state;
    h = r.hero;
    r = applyWithHero(s, h, { type: 'startShift' }, T0);
    expect(r.res.shiftPlan!.tipBonus).toBeCloseTo(0.5);
    const results = r.res.shiftPlan!.guests.map((_, i) => ({ i, outcome: 'served' as const, waitMs: 1000 }));
    r = applyWithHero(r.res.state, r.hero, { type: 'finishShift', results, cleanliness: 1 }, T0 + 60_000);
    expect(r.hero.buff).toBeUndefined();
  });
});

describe('журнал смены', () => {
  it('честный журнал сходится, слишком быстрые подачи — нет', async () => {
    const { verifyShiftLog, minCupMs, FIRST_GUEST_MS, NEXT_GUEST_GAP_MS } = await import('./shiftlog');
    const { expectedCup } = await import('./assembly');
    const { slotEffects } = await import('./engine');
    let s = join(fresh('manager'), 'b', T0, 'barista');
    s.stock = Object.fromEntries(Object.keys(s.stock).map((k) => [k, 200])) as CafeState['stock'];
    const r = run(s, 'b', { type: 'startShift' }, T0);
    const plan = r.shiftPlan!;
    const fx = slotEffects(r.state);
    const order = plan.guests.map((g, i) => ({ i, at: g.arriveMs })).sort((a, b) => a.at - b.at).map((x) => x.i);
    type Ev = import('./shiftlog').ShiftEvent;
    // играем по одному: пришёл → собрали → подали
    const honest: Ev[] = [];
    let t = FIRST_GUEST_MS;
    for (const i of order) {
      const g = plan.guests[i];
      honest.push({ k: 'arrive', i, t });
      const cup = expectedCup(g);
      let tt = t;
      for (let u = 0; u < (g.count ?? 1); u++) {
        tt += minCupMs(cup, fx) + 300;
        honest.push({ k: 'serve', i, t: tt, cup, tray: u === (g.count ?? 1) - 1 ? g.dessert ?? null : null });
      }
      t = Math.max(tt, t + NEXT_GUEST_GAP_MS) + 50;
    }
    const ok = verifyShiftLog(plan, honest, fx);
    expect(ok.reasons).toEqual([]);
    expect(ok.results.every((x) => x.outcome === 'served')).toBe(true);
    // мгновенные подачи
    const fast = honest.map((e, k) => ({ ...e, t: k * 10 }) as Ev);
    expect(verifyShiftLog(plan, fast, fx).ok).toBe(false);
    // финиш с журналом: неверный журнал не идёт в рейтинг, но деньги кофейне засчитаны
    const fin = run(r.state, 'b', { type: 'finishShift', results: [], cleanliness: 1, log: fast }, T0 + 60_000);
    expect(fin.summary!.verified).toBe(false);
    expect(fin.state.week.points).toBe(r.state.week.points);
    const good = run(r.state, 'b', { type: 'finishShift', results: [], cleanliness: 1, log: honest }, T0 + 60_000);
    expect(good.summary!.verified).toBe(true);
    expect(good.state.week.points).toBeGreaterThan(r.state.week.points);
  });
});

describe('Кубок барист', () => {
  it('одна попытка, место в группе с ботами, награда и таймер 24 ч', async () => {
    const { newHero } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    const { cupPlan, CUP_FX, cupReward } = await import('./cup');
    const { minCupMs, FIRST_GUEST_MS, NEXT_GUEST_GAP_MS } = await import('./shiftlog');
    const { expectedCup } = await import('./assembly');
    let h = newHero('b', 'B', T0);
    const st = applyHero(h, { type: 'cupStart' }, T0);
    h = st.hero;
    const plan = cupPlan(st.cup!.seed, st.cup!.startedAt);
    expect(plan.guests.length).toBe(7);
    // повторный старт — та же попытка
    expect(applyHero(h, { type: 'cupStart' }, T0 + 1000).cup!.seed).toBe(st.cup!.seed);
    const order = plan.guests.map((g, i) => ({ i, at: g.arriveMs })).sort((a, b) => a.at - b.at).map((x) => x.i);
    type Ev = import('./shiftlog').ShiftEvent;
    const log: Ev[] = [];
    let t = FIRST_GUEST_MS;
    for (const i of order) {
      log.push({ k: 'arrive', i, t });
      const cup = expectedCup(plan.guests[i]);
      const tt = t + minCupMs(cup, CUP_FX) + 200;
      log.push({ k: 'serve', i, t: tt, cup, tray: null });
      t = Math.max(tt, t + NEXT_GUEST_GAP_MS) + 50;
    }
    const fin = applyHero(h, { type: 'cupFinish', log }, T0 + 60_000);
    expect(fin.cup!.ok).toBe(true);
    expect(fin.cup!.served).toBe(7);
    expect(fin.reward!.place).toBeLessThanOrEqual(3); // идеальная смена — в призах против бронзовых ботов
    expect(fin.hero.wallet).toBe(cupReward(fin.reward!.place!, 0));
    expect(() => applyHero(fin.hero, { type: 'cupStart' }, T0 + 3600_000)).toThrow('cup_cooldown');
    expect(() => applyHero(fin.hero, { type: 'cupStart' }, T0 + 25 * 3600_000)).not.toThrow();
    // награды по местам
    expect(cupReward(1, 0)).toBe(600);
    expect(cupReward(4, 0)).toBe(200);
    expect(cupReward(10, 0)).toBe(120);
    expect(cupReward(20, 0)).toBe(50);
    expect(cupReward(1, 4)).toBe(1500);
  });

  it('лига меняется раз в неделю по среднему лучших 5', async () => {
    const { newHero } = await import('./hero');
    const { rollWeek } = await import('./heroRules');
    const h = newHero('b', 'B', T0);
    rollWeek(h, T0);
    h.cup.best = [9000, 9000, 9000, 9000, 9000];
    rollWeek(h, T0 + 8 * 24 * H);
    expect(h.cup.league).toBe(1);
    expect(h.cup.best).toEqual([]);
    rollWeek(h, T0 + 15 * 24 * H); // неделя без попыток — вниз
    expect(h.cup.league).toBe(0);
  });
});

describe('имя героя', () => {
  it('игрок вписывает имя сам; пустое нельзя; коллеги видят новое имя', async () => {
    const { applyWithHero, newHero, cleanHeroName } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    let h = newHero('b', 'Telegram', T0);
    expect(() => applyHero(h, { type: 'heroRename', name: '   ' }, T0)).toThrow('bad_name');
    h = applyHero(h, { type: 'heroRename', name: '  Барри   Кофейный  ' }, T0).hero;
    expect(h.name).toBe('Барри Кофейный');
    expect(cleanHeroName('a'.repeat(40)).length).toBe(20);
    const s = join(fresh('manager'), 'b', T0, 'barista');
    const r = applyWithHero(s, h, { type: 'seen' }, T0);
    expect(getPlayer(r.res.state, 'b')!.name).toBe('Барри Кофейный');
  });
});

describe('аватар героя', () => {
  it('выбирается из 12, коллеги видят его в кофейне', async () => {
    const { applyWithHero, newHero } = await import('./hero');
    const { applyHero } = await import('./heroRules');
    let h = newHero('b', 'B', T0);
    expect(() => applyHero(h, { type: 'heroAvatar', n: 13 }, T0)).toThrow('bad_command');
    h = applyHero(h, { type: 'heroAvatar', n: 7 }, T0).hero;
    const s = applyWithHero(join(fresh('manager'), 'b', T0, 'barista'), h, { type: 'seen' }, T0).res.state;
    expect(getPlayer(s, 'b')!.avatar).toBe(7);
  });
});

describe('кофейни-соседи', () => {
  it('30 уникальных, детерминированные; тройка недели держится около 4000–5000 очков', async () => {
    const { npcProfiles, npcState, visibleNpcs, WORLD_EPOCH, npcGuests } = await import('./npc');
    const ps = npcProfiles();
    expect(ps.length).toBe(30);
    expect(new Set(ps.map((p) => p.name)).size).toBe(30);
    expect(new Set(ps.map((p) => p.code)).size).toBe(30);
    const D = 24 * H;
    const at = WORLD_EPOCH + 40 * D;
    expect(npcState(ps[0], at)).toEqual(npcState(ps[0], at));
    // Самый активный живой: ~8 смен в день по ~10,4 очка за гостя
    const maxPlayerWeek = (level: number) => 8 * 7 * npcGuests(level) * 10.4;
    for (const day of [21, 35, 60, 100, 150]) {
      const t = WORLD_EPOCH + day * D;
      const third = npcProfiles()
        .map((p) => npcState(p, t).lastWeek.points)
        .sort((a, b) => b - a)[2];
      // Новичок на 1-м уровне в тройку не попадает, на 2-м (неделя 2–3) — попадает
      expect(third).toBeGreaterThan(maxPlayerWeek(1));
      expect(third).toBeLessThan(maxPlayerWeek(2));
    }
    // Уход: при 30 активных живых соседей не видно
    expect(visibleNpcs(at, 30).length).toBe(0);
    expect(visibleNpcs(at, 0).length).toBeGreaterThan(20);
  });
});
