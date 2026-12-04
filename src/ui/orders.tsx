// Заказы (доска, карточка на стойке, план сборки) и звёзды заведения.
import { DESSERTS, DRINKS, MILKS, STOCK_PACKS, recipeUsage, type StockId } from '../core/content';
import { CONFIG } from '../core/content';
import { availableMoney, cafeLevel, counterHolder, getPlayer, levelChecks, vitalsNow } from '../core/engine';
import { DRINK_LEVEL, LEVELS, LEVEL_FEE, LEVEL_MAX, ORDER_CLIENTS, examDrinks, examExtra, lineUnitPrice, orderDone, orderSlots, orderTotal, type Order } from '../core/orders';
import type { CafeState, ShiftGuest, ShiftPlan } from '../core/types';
import { fmtDuration, fmtNum, L, t } from '../i18n';
import { DessertIcon, MilkIcon } from './icons';
import { useGame } from './game';

/** Что ещё нужно со склада, чтобы доделать заказ, и чего не хватает. */
export function orderNeeds(s: CafeState, o: Order): { id: StockId; need: number; have: number }[] {
  const use: Partial<Record<StockId, number>> = {};
  for (const l of o.lines) {
    const rest = l.qty - l.done;
    if (rest <= 0) continue;
    if (l.drink) {
      const one = recipeUsage(l.drink, l.milk ?? 'regular', true);
      for (const k of Object.keys(one) as StockId[]) use[k] = (use[k] ?? 0) + (one[k] ?? 0) * rest;
    } else if (l.dessert) use[`ds_${l.dessert}`] = (use[`ds_${l.dessert}`] ?? 0) + rest;
  }
  return (Object.keys(use) as StockId[]).map((id) => ({ id, need: use[id] ?? 0, have: s.stock[id] ?? 0 }));
}

/** План «смены» для режима сборки: по позиции на каждый оставшийся напиток. */
export function orderPlan(o: Order, now: number): { plan: ShiftPlan; lineOf: number[] } {
  const guests: ShiftGuest[] = [];
  const lineOf: number[] = [];
  o.lines.forEach((l, li) => {
    if (!l.drink) return;
    for (let k = l.done; k < l.qty; k++) {
      guests.push({ order: l.drink, milk: l.milk ?? 'regular', patienceMs: 3_600_000, arriveMs: 0, takeaway: true });
      lineOf.push(li);
    }
  });
  return { plan: { v: 2, seed: 1, startedAt: now, durationMs: 3_600_000, guests, catInCafe: false, tipBonus: 0 }, lineOf };
}

function Lines({ o }: { o: Order }) {
  return (
    <div class="order-lines">
      {o.lines.map((l) => (
        <span class={`order-line ${l.done >= l.qty ? 'done' : ''}`}>
          {l.dessert ? <DessertIcon d={l.dessert} size={20} /> : l.drink && DRINKS[l.drink].recipe.dairy && l.milk && l.milk !== 'regular' ? <MilkIcon kind={l.milk} type={DRINKS[l.drink].recipe.dairy!.type} size={16} /> : null}
          <b>{l.qty}×</b> {l.dessert ? L(DESSERTS[l.dessert].name) : L(DRINKS[l.drink!].name)}
          {l.drink && l.milk && l.milk !== 'regular' && <i class="muted"> · {L(MILKS[l.milk].short)}</i>}
          {l.done > 0 && <i class="muted"> ({l.done}/{l.qty})</i>}
        </span>
      ))}
    </div>
  );
}

function Deadline({ o, now }: { o: Order; now: number }) {
  const left = o.deadline - now;
  return <span class={`order-deadline ${left < 6 * 3_600_000 ? 'soon' : ''}`}>⏳ {fmtDuration(Math.max(0, left))}</span>;
}

function Needs({ o }: { o: Order }) {
  const { state } = useGame();
  const short = orderNeeds(state, o).filter((x) => x.have < x.need);
  if (!short.length) return <div class="small ok-note">✓ {t('orderStockOk')}</div>;
  return (
    <div class="small warn-note">
      📦 {t('orderStockShort')}: {short.map((x) => `${L(STOCK_PACKS[x.id]?.name ?? { ru: x.id, en: x.id })} ${x.have}/${x.need}`).join(', ')}
    </div>
  );
}

/** Карточка активного заказа: прогресс, срок, склад; у баристы — «Собрать заказ». */
export function ActiveOrderCard({ o, onAssemble }: { o: Order; onAssemble?: () => void }) {
  const { state, me, now } = useGame();
  const c = ORDER_CLIENTS[o.client];
  const done = orderDone(o);
  const total = orderTotal(o);
  const p = getPlayer(state, me.id);
  const busy = counterHolder(state, me.id, now);
  const energy = p ? vitalsNow(state, p, now).energy : 0;
  return (
    <div class="card order-card-big">
      <div class="order-head">
        <span class="order-icon">{c.icon}</span>
        <div class="grow">
          <b>{L(c.name)}</b>
          {o.big && <span class="badge-big">{t('orderBig')}</span>}
          <div class="small muted">
            {t('orderReward', { r: fmtNum(o.reward), rep: o.rep })}
          </div>
        </div>
        <Deadline o={o} now={now} />
      </div>
      <div class="order-progress">
        <div class="op-fill" style={{ width: `${(done / total) * 100}%` }} />
        <span>{t('orderSent', { n: done, m: total })}</span>
      </div>
      <Lines o={o} />
      <Needs o={o} />
      {onAssemble && (
        <>
          <button class="btn primary wide" disabled={!!busy || energy < CONFIG.orderEnergyPerItem} onClick={onAssemble}>
            📦 {t('assembleOrder')}
          </button>
          {busy && <div class="locked-note center small">⏳ {t('counterBusy', { name: busy.name })}</div>}
          <div class="muted small center">{t('assembleHint', { e: CONFIG.orderEnergyPerItem })}</div>
        </>
      )}
    </div>
  );
}

/** Предложение на доске: управляющий принимает или отказывается. */
function OfferCard({ o, canAct, full }: { o: Order; canAct: boolean; full: boolean }) {
  const { state, send } = useGame();
  const c = ORDER_CLIENTS[o.client];
  const missing = o.lines.filter((l) => l.drink && !state.menu.includes(l.drink));
  const sum = o.lines.reduce((a, l) => a + lineUnitPrice(l) * l.qty, 0);
  return (
    <div class={`offer ${o.big ? 'big' : ''}`}>
      <div class="order-head">
        <span class="order-icon">{c.icon}</span>
        <div class="grow">
          <b>{L(c.name)}</b>
          {o.big && <span class="badge-big">{t('orderBig')}</span>}
          <div class="small muted">{t('orderOfferSub', { n: orderTotal(o), d: o.days ?? 1 })}</div>
        </div>
        <div class="offer-reward">
          <b>{fmtNum(o.reward)} 🪙</b>
          <span class="small muted">+{o.rep} 🤝</span>
          <span class="small muted strike">{fmtNum(sum)}</span>
        </div>
      </div>
      <Lines o={o} />
      {missing.length > 0 && <div class="small warn-note">🔒 {t('orderNeedsDrink', { d: missing.map((l) => L(DRINKS[l.drink!].name)).join(', ') })}</div>}
      {canAct ? (
        <div class="row gap">
          <button class="btn small ghost" onClick={() => send({ type: 'declineOrder', id: o.id })}>
            {t('orderDecline')}
          </button>
          <button class="btn small primary grow" disabled={missing.length > 0 || full} onClick={() => send({ type: 'acceptOrder', id: o.id })}>
            {full ? t('orderSlotsFull') : t('orderAccept')}
          </button>
        </div>
      ) : (
        <div class="muted small">{t('orderManagerAccepts')}</div>
      )}
    </div>
  );
}

/** Вкладка «Заказы» в «Кофейне». */
export function OrdersBoard({ onAssemble }: { onAssemble?: (id: string) => void }) {
  const { state, me } = useGame();
  const p = getPlayer(state, me.id);
  const isManager = p?.role === 'manager';
  const slots = orderSlots(cafeLevel(state));
  const full = state.orders.active.length >= slots;
  return (
    <>
      <div class="card">
        <div class="card-title">📦 {t('ordersTitle')}</div>
        <div class="muted small">{t('ordersHint')}</div>
        <div class="row gap small orders-stats">
          <span>🤝 {t('repWord')}: <b>{state.rep}</b></span>
          <span>✓ {state.orders.completed}</span>
          <span>{t('orderSlots', { n: state.orders.active.length, m: slots })}</span>
        </div>
      </div>
      {state.orders.active.map((o) => (
        <ActiveOrderCard o={o} onAssemble={p?.role === 'barista' && onAssemble ? () => onAssemble(o.id) : undefined} />
      ))}
      <div class="card">
        <div class="card-title">{t('ordersOffers')}</div>
        {state.orders.offers.length ? (
          state.orders.offers.map((o) => <OfferCard o={o} canAct={isManager} full={full} />)
        ) : (
          <div class="muted small">{t('ordersNoOffers')}</div>
        )}
        <div class="muted small">{t('ordersRefresh')}</div>
      </div>
    </>
  );
}

const CHECK_LABEL: Record<string, string> = {
  money: 'lvlReqMoney',
  rating: 'lvlReqRating',
  exam: 'lvlReqExam',
  stock: 'lvlReqStock',
  barista: 'lvlReqBarista',
};

export function StarRow({ n, size = 18 }: { n: number; size?: number }) {
  return (
    <span class="star-row" style={{ fontSize: `${size}px` }} aria-label={t('starsOf', { n, m: LEVEL_MAX })}>
      {Array.from({ length: LEVEL_MAX }, (_, i) => (
        <i class={i < n ? 'on' : ''}>★</i>
      ))}
    </span>
  );
}

const drinkName = (id: string) => (id === 'altMilk' ? t('altMilkWord') : DRINKS[id as keyof typeof DRINKS] ? L(DRINKS[id as keyof typeof DRINKS].name) : id);

/** Уровень кофейни: что даёт, что откроется дальше, заявка с экзаменом инспектора. */
export function LevelCard() {
  const { state, me, now, send } = useGame();
  const p = getPlayer(state, me.id);
  const lvl = cafeLevel(state);
  const next = LEVELS[lvl];
  const pend = state.levelUp?.pending;
  const last = state.levelUp?.last;
  const checks = levelChecks(state, now).filter((c) => CHECK_LABEL[c.key]);
  const blocked = levelChecks(state, now).filter((c) => !c.ok);
  const retry = blocked.find((c) => c.key === 'retry');
  const exam = examDrinks(lvl);
  const extra = examExtra(lvl);
  const nextDrinks = next ? Object.entries(DRINK_LEVEL).filter(([, l]) => l === lvl + 1).map(([d]) => d) : [];
  return (
    <>
      <div class="card stars-card">
        <div class="card-title">🏅 {t('levelTitle', { n: lvl })}</div>
        <div class="stars-big">
          <StarRow n={lvl} size={30} />
        </div>
        <div class="muted small center">{t('levelHint')}</div>
        <div class="small center">{t('levelPerks', { g: lvl - 1, p: Math.round((lvl - 1) * CONFIG.starPriceStep * 100), t: LEVELS[lvl - 1].team, o: orderSlots(lvl) })}</div>
      </div>
      {last && (
        <div class={`card inspection-last ${last.pass ? 'pass' : 'fail'}`}>
          <b>{last.pass ? `🎉 ${t('levelPassed', { n: last.level })}` : `🕵 ${t('levelFailed')}`}</b>
          {!last.pass && <div class="small">{last.reasons.map((r) => t(`inspFail_${r}`)).join(' · ')}</div>}
        </div>
      )}
      {next ? (
        <div class="card">
          <div class="card-title">{t('nextLevel', { n: lvl + 1 })}</div>
          <div class="small">{t('nextLevelGives', { t: next.team, o: next.orders })}{next.bigOrders && !LEVELS[lvl - 1].bigOrders ? ` · ${t('bigOrdersWord')}` : ''}</div>
          {nextDrinks.length > 0 && <div class="small muted">{t('nextLevelDrinks')}: {nextDrinks.map(drinkName).join(', ')}</div>}
          <div class="exam-box">
            <b class="small">🕵 {t('examTitle')}</b>
            <div class="small">{exam.map(drinkName).join(' · ')}</div>
            <div class="muted small">{extra === 'altMilk' ? t('examAltMilk') : extra === 'altMilkOrDessert' ? t('examAltOrDessert') : t('examPlain')}</div>
          </div>
          <ul class="star-checks">
            {checks.map((c) => (
              <li class={c.ok ? 'ok' : ''}>
                <span>{c.ok ? '✅' : '⬜'}</span>
                <span class="grow">
                  {t(CHECK_LABEL[c.key])}
                  {!c.ok && c.missing?.length ? <i class="muted"> — {c.missing.map(drinkName).join(', ')}</i> : null}
                </span>
                {c.need !== undefined && (
                  <b>
                    {c.key === 'money' ? fmtNum(Number(c.have)) : c.have} / {c.key === 'money' ? fmtNum(Number(c.need)) : c.need}
                  </b>
                )}
              </li>
            ))}
          </ul>
          {checks.some((c) => c.key === 'rating' && !c.ok) && <div class="muted small">💡 {t('ratingTip')}</div>}
          {pend ? (
            <div class="locked-note center">🕵 {t('inspectorComing')} · ❄️ {t('moneyFrozen', { n: fmtNum(pend.frozen) })}</div>
          ) : p?.role === 'manager' ? (
            <>
              <button class="btn primary wide" disabled={blocked.length > 0} onClick={() => send({ type: 'requestLevelUp' })}>
                🕵 {t('requestLevel', { c: fmtNum(next.cost) })}
              </button>
              <div class="muted small center">{t('levelFee', { f: fmtNum(Math.round(next.cost * LEVEL_FEE)) })}</div>
              {retry && <div class="muted small center">{t('inspectorRetry', { t: `${retry.have} ч` })}</div>}
            </>
          ) : (
            <div class="muted small center">{t('levelManager')}</div>
          )}
          <div class="muted small">{t('levelHow')}</div>
        </div>
      ) : (
        <div class="card center">🏆 {t('levelMax')}</div>
      )}
      {availableMoney(state) < state.money && <div class="muted small center">❄️ {t('moneyFrozenNote', { n: fmtNum(state.money - availableMoney(state)) })}</div>}
    </>
  );
}

/** Плашка на «Стойке»: инспектор придёт в эту смену. */
export function InspectorBanner() {
  const { state } = useGame();
  if (!state.levelUp?.pending) return null;
  return <div class="card inspector-banner">🕵 {t('inspectorBanner', { n: state.levelUp.pending.target })}</div>;
}
