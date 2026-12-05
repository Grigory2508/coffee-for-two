// Журнал действий смены и его перепроверка. Клиент записывает приход гостей, подачи и извинения;
// сервер (тем же кодом) проверяет, что так могло быть по правилам, и сам выводит итог по гостям.
// Если журнал не сходится с правилами, смена всё равно засчитывается кофейне, но не идёт в соревнования.
import { cupDiff, expectedCup, type Cup } from './assembly.ts';
import { CONFIG, type DessertId } from './content.ts';
import type { GuestResult, ShiftPlan } from './types.ts';

/** Когда подходит первый гость, пауза между гостями и доля терпения, после которой подходит следующий. */
export const FIRST_GUEST_MS = 800;
export const NEXT_GUEST_GAP_MS = 1500;
export const NEXT_GUEST_AT = 0.3;
/** Допуск на тики таймера и задержки устройства. */
const TOL = 600;
/** Минимум на одно касание (выбор шага). */
const TAP_MS = 120;

export type ShiftEvent =
  | { k: 'arrive'; i: number; t: number }
  | { k: 'serve'; i: number; t: number; cup: Cup; tray: DessertId | null }
  | { k: 'sorry'; i: number; t: number }
  | { k: 'end'; t: number };

export interface MachineFx {
  shotMs: number;
  steamMs: number;
  whipMs: number;
  waterMs: number;
  machineHeads: number;
}

/** Сколько минимум занимает сборка этой чашки (таймеры шагов + касания). */
export function minCupMs(cup: Cup, fx: MachineFx): number {
  let ms = 0;
  let taps = 0;
  if (cup.vessel) taps++;
  if (cup.ice) taps++;
  if (cup.base) {
    taps++;
    ms += fx.shotMs * (cup.base === 'double' && fx.machineHeads < 2 ? 2 : 1) * (cup.base === 'lungo' ? 1.3 : cup.base === 'ristretto' ? 0.8 : 1);
  }
  if (cup.flavor) taps++;
  if (cup.dairy) taps++;
  if (cup.texture) {
    taps++;
    ms += fx.steamMs;
  }
  if (cup.whip) {
    taps++;
    ms += fx.whipMs;
  }
  if (cup.water) {
    taps++;
    ms += fx.waterMs;
  }
  if (cup.topping) taps++;
  return ms + taps * TAP_MS;
}

export interface LogCheck {
  ok: boolean;
  reasons: string[];
  results: GuestResult[];
}

/** Проверить журнал смены и вывести итог по каждому гостю. */
export function verifyShiftLog(plan: ShiftPlan, log: ShiftEvent[], fx: MachineFx): LogCheck {
  const reasons = new Set<string>();
  const n = plan.guests.length;
  const order = plan.guests.map((g, i) => ({ i, at: g.arriveMs })).sort((a, b) => a.at - b.at).map((x) => x.i);
  const arrivedAt = new Map<number, number>();
  const done = new Map<number, GuestResult>();
  const made = new Map<number, number>();
  let lastT = -1;
  let busyUntil = 0; // к этому моменту готова предыдущая чашка
  let ended = false;
  let nextIdx = 0;
  let prevArrive: { i: number; t: number } | null = null;

  const evs = Array.isArray(log) ? log.slice(0, 400) : [];
  for (const e of evs) {
    if (!e || typeof e.t !== 'number' || !Number.isFinite(e.t)) {
      reasons.add('bad_event');
      continue;
    }
    if (e.t < lastT) reasons.add('time_order');
    lastT = Math.max(lastT, e.t);
    if (e.t > (plan.durationMs ?? 180_000) + 60_000) reasons.add('too_late');
    if (ended) {
      reasons.add('after_end');
      continue;
    }
    if (e.k === 'end') {
      ended = true;
      continue;
    }
    const i = (e as { i: number }).i;
    if (!Number.isInteger(i) || i < 0 || i >= n) {
      reasons.add('bad_guest');
      continue;
    }
    if (e.k === 'arrive') {
      // Гости подходят строго по очереди плана и не раньше, чем позволяют правила
      if (order[nextIdx] !== i) reasons.add('arrive_order');
      nextIdx++;
      if (arrivedAt.has(i)) reasons.add('arrive_twice');
      if (!prevArrive) {
        if (e.t < FIRST_GUEST_MS - TOL) reasons.add('arrive_early');
      } else {
        const gap = e.t - prevArrive.t;
        const prevDone = done.get(prevArrive.i);
        const prevServedBy = prevDone ? arrivedAt.get(prevArrive.i)! + prevDone.waitMs : Infinity;
        const readyAt = Math.max(prevArrive.t + NEXT_GUEST_GAP_MS, Math.min(prevServedBy, prevArrive.t + NEXT_GUEST_AT * plan.guests[prevArrive.i].patienceMs));
        if (gap < NEXT_GUEST_GAP_MS - TOL || e.t < readyAt - TOL) reasons.add('arrive_early');
      }
      const waiting = [...arrivedAt.keys()].filter((g) => !done.has(g)).length;
      if (waiting >= CONFIG.counterSlots) reasons.add('counter_full');
      arrivedAt.set(i, e.t);
      prevArrive = { i, t: e.t };
      continue;
    }
    const since = arrivedAt.get(i);
    if (since === undefined) {
      reasons.add('not_arrived');
      continue;
    }
    if (done.has(i)) {
      reasons.add('served_twice');
      continue;
    }
    if (e.k === 'sorry') {
      done.set(i, { i, outcome: 'left', waitMs: Math.max(0, e.t - since) });
      continue;
    }
    // Подача: чашку нельзя собрать быстрее таймеров машины; собирается одна чашка за раз
    const cup = (e.cup ?? {}) as Cup;
    const need = minCupMs(cup, fx) * 0.85;
    const start = Math.max(busyUntil, since);
    if (e.t - start < need - TOL) reasons.add('too_fast');
    busyUntil = e.t;
    const g = plan.guests[i];
    const units = g.count ?? 1;
    const ok = cupDiff(cup, expectedCup(g)).length === 0;
    const k = (made.get(i) ?? 0) + 1;
    if (ok && k < units) {
      made.set(i, k);
      continue;
    }
    const dessertOk = (g.dessert ?? null) === (e.tray ?? null);
    done.set(i, { i, outcome: ok && dessertOk ? 'served' : 'wrong', waitMs: Math.max(0, e.t - since) });
  }
  const results: GuestResult[] = [];
  for (let i = 0; i < n; i++) results.push(done.get(i) ?? { i, outcome: 'left', waitMs: plan.guests[i].patienceMs });
  return { ok: reasons.size === 0, reasons: [...reasons], results };
}
