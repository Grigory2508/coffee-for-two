import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cupDiff, cupUsage, expectedCup, type Cup } from '../core/assembly';
import {
  BASES,
  BASE_ORDER,
  CONFIG,
  MILK_ORDER,
  DESSERTS,
  DESSERT_ORDER,
  DRINKS,
  FLAVORS,
  FLAVOR_ORDER,
  MILKS,
  REGULARS,
  STEP_NAMES,
  TEXTURES,
  TEXTURE_ORDER,
  TOPPINGS,
  TOPPING_ORDER,
  VESSELS,
  VESSEL_ORDER,
  dairyStock,
  type DairyPick,
  type DessertId,
  type StepId,
  type StockId,
} from '../core/content';
import { availableMilks, guestPrice, slotEffects } from '../core/engine';
import type { GuestResult, ShiftPlan, ShiftSegment } from '../core/types';
import { L, nb, t } from '../i18n';
import { now as clockNow } from '../platform/clock';
import { tg } from '../platform/telegram';
import { CupView } from './cup';
import { art, DessertIcon, GuestHead, Img, MilkIcon } from './icons';
import { useGame } from './game';

// Смена: до трёх гостей у стойки (у них тикает терпение), остальные ждут в очереди без таймера.
// Напиток собирается по шагам 1–8, как в настоящей кофейне; конец сборки решает игрок кнопкой «Подать».
// Внизу две панели: «Напиток» (текущий шаг) и «Десерты» (витрина 4×4) — переключаются свайпом или стрелкой.

/** Случайные гости — спрайты guest-g1…g9; постоянные — guest-<id>. */
const GUEST_POOL = 9;
const SEG_ICON: Record<ShiftSegment['kind'], string> = { morning: '🌅', day: '☀️', lunch: '🍽', evening: '🌙' };

interface Popup {
  id: number;
  text: string;
  good: boolean;
}

/** Шаг сборки заказа: шаги рецепта и, если гость хочет, десерт последним. */
type SeqStep = StepId | 'dessert';
interface Timer {
  step: SeqStep;
  until: number;
  total: number;
}

export function Shift({ plan, onDone }: { plan: ShiftPlan; onDone: (results: GuestResult[], cleanliness: number) => void }) {
  const { state } = useGame();
  const duration = plan.durationMs ?? CONFIG.shiftMaxMs;
  const segs = plan.segments ?? [];
  const startOffset = Math.max(0, clockNow() - plan.startedAt);
  const t0 = useRef(performance.now() - startOffset);
  const [elapsed, setElapsed] = useState(startOffset);
  // Ход смены сохраняется в браузере: перезагрузка Mini App не обнуляет обслуженных гостей и монеты
  const saveKey = `cft:shift:${plan.startedAt}:${plan.seed ?? ''}`;
  const saved = useMemo(() => loadShift(saveKey), []);
  const [results, setResults] = useState<Map<number, GuestResult>>(() => new Map(saved?.results ?? []));
  // Кто и когда подошёл к стойке. Гости не уходят: терпение влияет только на оценку и чаевые
  const [arrivedAt, setArrivedAt] = useState<Map<number, number>>(() => new Map(saved?.arrivedAt ?? []));
  const lastArrived = useRef<number | null>(saved?.lastArrived ?? null);
  const [selected, setSelected] = useState<number | null>(null);
  const [cup, setCup] = useState<Cup>({});
  const [timer, setTimer] = useState<Timer | null>(null);
  const [tray, setTray] = useState<DessertId | null>(null);
  const [page, setPage] = useState(0);
  const swipeX = useRef<number | null>(null);
  const [stock, setStock] = useState<Record<StockId, number>>(() => saved?.stock ?? { ...state.stock });
  const [popups, setPopups] = useState<Popup[]>([]);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [wipes, setWipes] = useState(0);
  const [leaving, setLeaving] = useState<{ i: number; ok: boolean; key: number } | null>(null);
  const [streak, setStreak] = useState(saved?.streak ?? 0);
  const [coins, setCoins] = useState(saved?.coins ?? 0);
  useEffect(() => {
    try {
      localStorage.setItem(saveKey, JSON.stringify({ results: [...results], arrivedAt: [...arrivedAt], lastArrived: lastArrived.current, stock, streak, coins }));
    } catch {
      /* без хранилища — как раньше, только в памяти */
    }
  }, [results, arrivedAt, stock, streak, coins]);
  const finished = useRef(false);

  const fx = slotEffects(state);
  const milks = availableMilks(state);
  // Ристретто и лунго открываются рецептами; вкус — если он есть хоть в одном открытом напитке
  const menuBases = useMemo(() => new Set(state.menu.map((d) => DRINKS[d]?.recipe.base).filter(Boolean)), []);
  const menuFlavors = useMemo(() => new Set(state.menu.map((d) => DRINKS[d]?.recipe.flavor).filter(Boolean)), []);
  const baseOpen = (b: string) => b === 'espresso' || b === 'double' || menuBases.has(b as never);

  // Мини-тур первой смены: пока открыта подсказка, часы смены стоят (не дольше TOUR_MAX_MS — сервер даёт минуту запаса)
  const [tour, setTour] = useState(() => (wantTour() ? 0 : -1));
  const pausedAt = useRef<number | null>(null);
  const pausedTotal = useRef(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (pausedAt.current !== null) {
        if (pausedTotal.current + performance.now() - pausedAt.current > TOUR_MAX_MS) endTour();
        return;
      }
      setElapsed(performance.now() - t0.current);
    }, 100);
    return () => window.clearInterval(id);
  }, []);
  function pause(on: boolean) {
    if (on && pausedAt.current === null) pausedAt.current = performance.now();
    if (!on && pausedAt.current !== null) {
      const d = performance.now() - pausedAt.current;
      t0.current += d;
      pausedTotal.current += d;
      pausedAt.current = null;
    }
  }
  function endTour() {
    pause(false);
    setTour(-1);
    try {
      localStorage.setItem('cft:tour:shift', '1');
    } catch {
      /* без хранилища тур просто покажется ещё раз */
    }
  }

  // Таймер шага закончился — переходим дальше
  useEffect(() => {
    if (timer && timer.until <= elapsed) {
      setTimer(null);
      tg.haptic('tap');
    }
  }, [elapsed]);

  // Стойка: гости в порядке плана. Следующий подходит, когда у предыдущего терпение упало до 70 % или его уже обслужили
  const order = useMemo(() => plan.guests.map((g, i) => ({ i, at: g.arriveMs })).sort((a, b) => a.at - b.at).map((x) => x.i), []);
  const counter = order.filter((i) => arrivedAt.has(i) && !results.has(i)).map((i) => ({ i, since: arrivedAt.get(i)! }));
  const moreComing = order.some((i) => !arrivedAt.has(i));

  useEffect(() => {
    if (finished.current) return;
    const next = new Map(results);
    let changed = false;
    // новый гость
    const nextI = order.find((i) => !arrivedAt.has(i));
    if (nextI !== undefined && elapsed < duration && counter.length < CONFIG.counterSlots) {
      const last = lastArrived.current;
      const since = last === null ? 0 : elapsed - arrivedAt.get(last)!;
      const ready = last === null ? elapsed >= FIRST_GUEST_MS : since >= NEXT_GUEST_GAP_MS && (next.has(last) || since >= NEXT_GUEST_AT * plan.guests[last].patienceMs);
      if (ready) {
        const arr = new Map(arrivedAt);
        arr.set(nextI, elapsed);
        lastArrived.current = nextI;
        setArrivedAt(arr);
      }
    }
    if (selected === null || !counter.some((c) => c.i === selected)) {
      const first = counter[0]?.i ?? null;
      if (first !== selected) setSelected(first);
    }
    // конец смены: необслуженные уходят без напитка
    if (elapsed >= duration) {
      plan.guests.forEach((g, i) => {
        if (!next.has(i)) {
          next.set(i, { i, outcome: 'left', waitMs: g.patienceMs });
          changed = true;
        }
      });
    }
    if (changed) setResults(next);
    if (next.size === plan.guests.length) {
      finished.current = true;
      clearShift(saveKey);
      window.setTimeout(() => onDone([...next.values()], 1), 600);
    }
  }, [elapsed]);

  const guestArt = (i: number) => {
    const g = plan.guests[i];
    return g.regular ? `guest-${g.regular}` : `guest-g${((plan.seed + i) % GUEST_POOL) + 1}`;
  };
  const Head = ({ i, size }: { i: number; size: number }) => (
    <GuestHead name={guestArt(i)} size={size} />
  );

  // Склад с учётом того, что уже в чашке и на подносе
  const inUse = cupUsage(cup);
  const left = (k: StockId) => (stock[k] ?? 0) - (inUse[k] ?? 0) - (tray && k === `ds_${tray}` ? 1 : 0);

  function popup(text: string, good: boolean) {
    const id = Math.random();
    setPopups((p) => [...p, { id, text, good }]);
    window.setTimeout(() => setPopups((p) => p.filter((x) => x.id !== id)), good ? 1500 : 3200);
  }

  // Шаги — только те, что нужны выбранному заказу; текущий — первый несделанный
  const want = sel0() ? expectedCup(sel0()!) : null;
  function sel0() {
    return selected !== null ? plan.guests[selected] : null;
  }
  const seq: SeqStep[] = want ? [...wantItems(want).map((x) => x.id), ...(sel0()?.dessert ? (['dessert'] as const) : [])] : [];
  const isDone = (st: SeqStep) => (st === 'dessert' ? !!tray : (cup as Record<string, unknown>)[st] != null && (cup as Record<string, unknown>)[st] !== false);
  const step: SeqStep | null = want ? seq.find((st) => !isDone(st)) ?? null : null;
  useEffect(() => setPage(0), [step, selected]);

  /** Выбор на текущем шаге: записываем в чашку, запускаем таймер (если шаг занимает время). */
  function choose(patch: Partial<Cup>, key: string, ms = 0) {
    if (timer) {
      tg.haptic('error');
      return;
    }
    if (finished.current || !step) return;
    const nc = { ...cup, ...patch };
    // смена молока на сливки и обратно сбрасывает шаги 6а/6б
    if (patch.dairy) {
      delete nc.texture;
      delete nc.whip;
    }
    tg.haptic('select');
    setCup(nc);
    if (ms) setTimer({ step, until: elapsed + ms, total: ms });
    void key;
  }

  function pourOut() {
    if (timer) return;
    tg.haptic('tap');
    setCup({});
    setTray(null);
  }

  /** Тап по сделанному шагу в рецепте — переделать его (посуду и кофе не переделать — только вылить). */
  function redo(st: SeqStep) {
    if (timer || !isDone(st)) return;
    if (st === 'vessel' || st === 'base') {
      tg.haptic('error');
      popup(t('cantRedo'), false);
      return;
    }
    tg.haptic('tap');
    if (st === 'dessert') return setTray(null);
    const nc = { ...cup } as Record<string, unknown>;
    delete nc[st];
    if (st === 'dairy') {
      delete nc.texture;
      delete nc.whip;
    }
    setCup(nc as Cup);
  }

  /** Выбрать другого гостя можно, только если текущий заказ ещё не начат. */
  function pick(i: number) {
    if (i === selected) return;
    if (cup.vessel || tray) {
      tg.haptic('error');
      popup(t('finishFirst'), false);
      return;
    }
    setSelected(i);
  }

  /** Хватит ли склада на заказ гостя (с учётом уже начатого в чашке). */
  function canMake(i: number) {
    const g = plan.guests[i];
    const need = cupUsage(expectedCup(g)) as Record<string, number>;
    for (const [k, n] of Object.entries(need)) if ((stock[k as StockId] ?? 0) < n) return false;
    if (g.dessert && (stock[`ds_${g.dessert}`] ?? 0) < 1) return false;
    return true;
  }

  /** Продукт кончился — извиниться: гость уходит без напитка, смена не встаёт. */
  function apologize() {
    if (finished.current || selected === null) return;
    const i = selected;
    const next = new Map(results);
    next.set(i, { i, outcome: 'left', waitMs: Math.max(0, elapsed - (arrivedAt.get(i) ?? elapsed)) });
    setResults(next);
    setSelected(null);
    setCup({});
    setTray(null);
    tg.haptic('tap');
    popup(t('apologized'), false);
  }

  function serve() {
    if (finished.current || timer || step !== null || selected === null) return;
    const i = selected;
    const g = plan.guests[i];
    const since = arrivedAt.get(i) ?? elapsed;
    const waitMs = Math.max(0, elapsed - since);
    const diff = cupDiff(cup, expectedCup(g));
    const dessertOk = (g.dessert ?? null) === tray;
    const ok = diff.length === 0 && dessertOk;
    // со склада уходит то, что реально собрано
    const ns = { ...stock };
    for (const [k, n] of Object.entries(cupUsage(cup)) as [StockId, number][]) ns[k] = (ns[k] ?? 0) - n;
    if (tray) ns[`ds_${tray}`] = (ns[`ds_${tray}`] ?? 0) - 1;
    setStock(ns);
    const next = new Map(results);
    next.set(i, { i, outcome: ok ? 'served' : 'wrong', waitMs });
    setResults(next);
    setSelected(null);
    const key = Math.random();
    setLeaving({ i, ok, key });
    window.setTimeout(() => setLeaving((l) => (l?.key === key ? null : l)), 900);
    setCup({});
    setTray(null);
    if (ok) {
      tg.haptic('success');
      setStreak(streak + 1);
      setCoins(coins + guestPrice(g));
      popup(`+${guestPrice(g)} 🪙`, true);
    } else {
      tg.haptic('error');
      setStreak(0);
      const wanted = new Map(wantItems(expectedCup(g)).map((x) => [x.id, x.label]));
      const parts = diff.map((s) => (wanted.has(s) ? `${L(STEP_NAMES[s]).toLowerCase()}: ${wanted.get(s)!.toLowerCase()}` : `${t('extraWord')} ${L(STEP_NAMES[s]).toLowerCase()}`));
      if (!dessertOk) parts.push(g.dessert ? `${t('dessertWord')}: ${L(DESSERTS[g.dessert].name).toLowerCase()}` : `${t('extraWord')} ${t('dessertWord')}`);
      popup(t('notLikeThat', { what: parts.join(', ') }), false);
    }
  }

  function endEarly() {
    if (finished.current) return;
    setConfirmEnd(false);
    finished.current = true;
    clearShift(saveKey);
    const next = new Map(results);
    plan.guests.forEach((g, i) => {
      if (!next.has(i)) next.set(i, { i, outcome: 'left', waitMs: g.patienceMs });
    });
    onDone([...next.values()], 1);
  }

  const timeLeft = Math.max(0, duration - elapsed);
  const servedCount = [...results.values()].filter((r) => r.outcome === 'served').length;
  const sel = selected !== null ? plan.guests[selected] : null;
  useEffect(() => {
    if (counter.length) setWipes(0);
  }, [counter.length > 0]);
  const tourOn = tour >= 0 && tour < TOUR.length && !!sel;
  useEffect(() => pause(tourOn), [tourOn]);
  const canServe = !!sel && step === null && !timer;
  const progress = timer ? { step: timer.step, p: 1 - Math.max(0, timer.until - elapsed) / timer.total } : null;

  // ---------- панели шагов ----------

  function DrinkPanel() {
    if (!sel) return <div class="step-done muted">{t('waitGuest')}</div>;
    if (!step) return <div class="step-done ready-note">{t('readyToServe')}</div>;
    switch (step) {
      case 'dessert':
        return DessertPanel();
      case 'vessel':
        return (
          <div class="opt-grid four" style={gs(VESSEL_ORDER.length, 4)}>
            {VESSEL_ORDER.map((v) => {
              const out = v === 'paper' && left('cups') <= 0;
              return (
                <button class="opt" data-k={`vessel:${v}`} disabled={out} onClick={() => choose({ vessel: v }, v)}>
                  <Img name={`vessel-${v}`} size={40} />
                  <span>{L(VESSELS[v].name)}</span>
                  {v === 'paper' && <i class="opt-n">{out ? t('outOf') : left('cups')}</i>}
                </button>
              );
            })}
          </div>
        );
      case 'ice':
        return (
          <div class="opt-grid one" style={gs(1, 1)}>
            <button class="opt wide" data-k="ice:true" onClick={() => choose({ ice: true }, 'ice')}>
              <Img name="act-ice" size={44} />
              <span>{t('addIce')}</span>
            </button>
          </div>
        );
      case 'base':
        return (
          <div class="opt-grid four" style={gs(BASE_ORDER.length, 4)}>
            {BASE_ORDER.map((b) => {
              const open = baseOpen(b);
              const beans = left('beans') >= BASES[b].beans;
              const ms = fx.shotMs * (b === 'double' && fx.machineHeads < 2 ? 2 : 1) * (b === 'lungo' ? 1.3 : b === 'ristretto' ? 0.8 : 1);
              return (
                <button class={`opt ${open ? '' : 'locked'}`} data-k={`base:${b}`} disabled={!open || !beans} onClick={() => choose({ base: b }, b, Math.round(ms))}>
                  <Img name={`base-${b}`} size={40} />
                  <span>{L(BASES[b].name)}</span>
                  <i class="opt-n">{open ? (beans ? t('sec', { n: (ms / 1000).toFixed(1) }) : t('outOf')) : '🔒'}</i>
                </button>
              );
            })}
          </div>
        );
      case 'flavor':
        return (
          paged(
            'grid4',
            4,
            FLAVOR_ORDER.filter((f) => menuFlavors.has(f)).map((f) => {
              const open = true;
              const n = left(`syr_${f}`);
              return (
                <button class={`opt cell ${open ? '' : 'locked'}`} data-k={`flavor:${f}`} disabled={!open || n <= 0} onClick={() => choose({ flavor: f }, f)} aria-label={L(FLAVORS[f].name)}>
                  <Img name={`syr-${f}`} size={34} />
                  <span>{L(FLAVORS[f].name)}</span>
                  {!open ? <i class="opt-n">🔒</i> : n <= 5 && <i class="opt-n">{n > 0 ? n : t('outOf')}</i>}
                </button>
              );
            }),
          )
        );
      case 'dairy':
        return (
          paged(
            'grid4 dairy-grid',
            4,
            // только той температуры, что нужна напитку: горячее — к горячим, холодное — к холодным
            MILK_ORDER.filter((kind) => milks.includes(kind)).flatMap((kind) => (['milk', 'cream'] as const).map((type) => ({ kind, type, temp: want?.dairy?.temp ?? 'hot' }) as DairyPick)).map((d: DairyPick) => {
              const open = true;
              const n = left(dairyStock(d.kind, d.type));
              return (
                <button
                  class={`opt cell ${d.temp}`}
                  data-k={`dairy:${d.kind}-${d.type}-${d.temp}`}
                  disabled={!open || n <= 0}
                  onClick={() => choose({ dairy: d }, `${d.kind}${d.type}${d.temp}`)}
                  aria-label={`${d.type === 'milk' ? L(MILKS[d.kind].name) : L(MILKS[d.kind].cream)} · ${t(d.temp === 'hot' ? 'hot' : 'cold')}`}
                >
                  <MilkIcon kind={d.kind} type={d.type} size={30} />
                  <span>{L(MILKS[d.kind].short)}</span>
                  <b class="dtype">{t(d.type === 'milk' ? 'milkWord' : 'creamWord')}</b>
                  <i class="temp-dot">{d.temp === 'hot' ? '♨' : '❄'}</i>
                  {!open ? <i class="opt-n">🔒</i> : n <= 3 && <i class="opt-n">{n > 0 ? n : t('outOf')}</i>}
                </button>
              );
            }),
          )
        );
      case 'texture':
        return (
          <div class="opt-grid three" style={gs(TEXTURE_ORDER.length, 3)}>
            {TEXTURE_ORDER.map((x) => (
              <button class="opt" data-k={`texture:${x}`} onClick={() => choose({ texture: x }, x, fx.steamMs)}>
                <Img name={`tex-${x}`} size={40} />
                <span>{L(TEXTURES[x])}</span>
                <i class="opt-n">{t('sec', { n: (fx.steamMs / 1000).toFixed(1) })}</i>
              </button>
            ))}
          </div>
        );
      case 'whip':
        return (
          <div class="opt-grid one" style={gs(1, 1)}>
            <button class="opt wide" data-k="whip:true" onClick={() => choose({ whip: true }, 'whip', fx.whipMs)}>
              <Img name="act-whip" size={44} />
              <span>{t('whipDrink')}</span>
            </button>
          </div>
        );
      case 'water':
        return (
          <div class="opt-grid one" style={gs(1, 1)}>
            <button class="opt wide" data-k="water:true" onClick={() => choose({ water: true }, 'water', fx.waterMs)}>
              <Img name="act-water" size={44} />
              <span>{t('addWater')}</span>
              <i class="opt-n">{t('sec', { n: (fx.waterMs / 1000).toFixed(1) })}</i>
            </button>
          </div>
        );
      case 'topping':
        return (
          paged(
            'four',
            4,
            TOPPING_ORDER.map((x) => (
              <button class="opt" data-k={`topping:${x}`} onClick={() => choose({ topping: x }, x)}>
                <Img name={`top-${x}`} size={40} />
                <span>{L(TOPPINGS[x].name)}</span>
              </button>
            )),
          )
        );
    }
  }

  function DessertPanel() {
    return paged(
      'grid4',
      4,
      DESSERT_ORDER.filter((d) => (stock[`ds_${d}`] ?? 0) > 0 || sel?.dessert === d).map((d) => {
          const n = left(`ds_${d}`);
          const has = (stock[`ds_${d}`] ?? 0) > 0;
          return (
            <button class={`opt cell ${has ? '' : 'locked'} ${tray === d ? 'on' : ''}`} data-k={`ds:${d}`} disabled={!has || (n <= 0 && tray !== d)} onClick={() => { tg.haptic('select'); setTray(d); }}>
              <DessertIcon d={d} size={34} />
              <span>{L(DESSERTS[d].name)}</span>
              {has && <i class="opt-n">{n}</i>}
            </button>
          );
        }),
    );
  }

  /** Плитки шага: больше 8 — листаем страницами по 8 (кнопки ‹ › или свайп). */
  function paged(cls: string, cols: number, items: preact.JSX.Element[]) {
    if (!items.length) return <div class="step-hint muted small">{t('noFlavorsYet')}</div>;
    const pages = Math.ceil(items.length / PAGE);
    const pg = Math.min(page, pages - 1);
    const shown = items.slice(pg * PAGE, pg * PAGE + PAGE);
    return (
      <>
        <div
          class={`opt-grid ${cls}`}
          style={gs(pages > 1 ? PAGE : shown.length, cols)}
          onTouchStart={(e) => (swipeX.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - (swipeX.current ?? 0);
            swipeX.current = null;
            if (Math.abs(dx) > 40 && pages > 1) setPage(Math.max(0, Math.min(pages - 1, pg + (dx < 0 ? 1 : -1))));
          }}
        >
          {shown}
        </div>
        {pages > 1 && (
          <div class="pager">
            <button class="btn small ghost pager-prev" disabled={pg === 0} onClick={() => setPage(pg - 1)} aria-label={t('pagePrev')}>
              ‹
            </button>
            <span class="pager-dots">
              {Array.from({ length: pages }, (_, k) => (
                <i class={k === pg ? 'on' : ''} />
              ))}
            </span>
            <button class="btn small ghost pager-next" disabled={pg === pages - 1} onClick={() => setPage(pg + 1)} aria-label={t('pageNext')}>
              ›
            </button>
          </div>
        )}
      </>
    );
  }


  return (
    <div class="shift">
      {tourOn && <TourTip step={tour} onNext={() => (tour + 1 >= TOUR.length ? endTour() : setTour(tour + 1))} onSkip={endTour} />}
      {confirmEnd && (
        <div class="sheet-bg" onClick={() => setConfirmEnd(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="sheet-grip" />
            <h3>{t('endShiftQ')}</h3>
            <p class="muted">{t('endShiftWarn', { n: plan.guests.length - results.size })}</p>
            <div class="row gap">
              <button class="btn grow" onClick={endEarly}>
                {t('endShift')}
              </button>
              <button class="btn primary grow" onClick={() => setConfirmEnd(false)}>
                {t('stayShift')}
              </button>
            </div>
          </div>
        </div>
      )}
      <div class="shift-top">
        <div class={`shift-clock ${timeLeft < 15000 ? 'low' : ''}`} aria-label={t('secLeft', { n: Math.ceil(timeLeft / 1000) })}>
          {`${Math.floor(Math.ceil(timeLeft / 1000) / 60)}:${String(Math.ceil(timeLeft / 1000) % 60).padStart(2, '0')}`}
        </div>
        {/* Прогресс-бар = расписание: пики тёплым цветом, затишья светлым, бегунок — сейчас */}
        <div class="wave-bar grow">
          {segs.map((g) => (
            <div class={`wave-seg ${g.density > 1 ? 'peak' : 'calm'}`} style={{ flex: g.share }} title={SEG_ICON[g.kind]} />
          ))}
          <div class="wave-past" style={{ width: `${Math.min(100, (elapsed / duration) * 100)}%` }} />
          <div class="wave-runner" style={{ left: `${Math.min(100, (elapsed / duration) * 100)}%` }} />
        </div>
        <span class="shift-chip">
          ☕ {servedCount}/{plan.guests.length}
        </span>
        <span class="shift-chip">🪙 {coins}</span>
        {streak >= 2 && <span class="shift-chip streak">🔥 ×{streak}</span>}
        <button class="shift-close" onClick={() => (results.size === plan.guests.length ? endEarly() : setConfirmEnd(true))} aria-label={t('endShift')}>
          ✕
        </button>
      </div>

      {/* Стойка: фон, выбранный гость за прилавком, передняя часть прилавка поверх, реплика с заказом */}
      <div class="shift-scene counter-scene">
        <div class="cs-inner">
          <img class="cs-bg" src={art('scene-counter')} alt="" draggable={false} />
        </div>
        {leaving && leaving.i !== selected && <img class={`cs-guest leaving ${leaving.ok ? 'ok' : 'bad'}`} key={`l${leaving.key}`} src={art(guestArt(leaving.i))} alt="" draggable={false} />}
        {sel && selected !== null && <img class={`cs-guest ${leaving && leaving.i !== selected ? 'after-leave' : ''}`} key={selected} src={art(guestArt(selected))} alt="" draggable={false} />}
        {popups.map((p) => (
          <div class={`scene-popup ${p.good ? 'good' : 'bad'}`} key={p.id}>
            {p.text}
          </div>
        ))}
        {leaving && <div class={`cs-react ${leaving.ok ? 'ok' : 'bad'}`} key={`r${leaving.key}`}>{leaving.ok ? '💖' : '😕'}</div>}
        <div class="cs-inner">
          <img class="cs-front" src={art('scene-counter-front')} alt="" draggable={false} />
        </div>
        {sel && (
          <div class="cs-bubble">
            {sel.regular && <span class="cs-who">★ {L(REGULARS[sel.regular].name)}</span>}
            <span class="cs-drink">{nb(L(DRINKS[sel.order].name))}</span>
            <span class="cs-extras">
              {DRINKS[sel.order].recipe.dairy && sel.milk !== 'regular' && (
                <span class="cs-chip">
                  <MilkIcon kind={sel.milk} type={DRINKS[sel.order].recipe.dairy!.type} size={16} /> {L(MILKS[sel.milk].short)}
                </span>
              )}
              {sel.dessert && (
                <span class="cs-chip">
                  + <DessertIcon d={sel.dessert} size={18} />
                </span>
              )}
              <span class={`cs-chip to-go ${sel.takeaway ? 'away' : 'here'}`}>{sel.takeaway ? `🥤 ${t('toGoWord')}` : `☕ ${t('hereWord')}`}</span>
            </span>
          </div>
        )}
      </div>

      {/* Стойка: до трёх гостей с терпением; тап — выбрать, кому собираем */}
      <div class="counter-row">
        {counter.map((c) => {
          const g = plan.guests[c.i];
          const lft = Math.max(0, 1 - (elapsed - c.since) / g.patienceMs);
          const ring = lft > 0.5 ? 'var(--ok)' : lft > 0.25 ? 'var(--warn)' : 'var(--bad)';
          const dairy = DRINKS[g.order].recipe.dairy;
          return (
            <button class={`order-card ${selected === c.i ? 'on' : ''} ${lft < 0.25 ? 'angry' : ''} ${selected !== c.i && (cup.vessel || tray) ? 'locked-pick' : ''}`} key={c.i} onClick={() => pick(c.i)} data-want={JSON.stringify({ ...expectedCup(g), ds: g.dessert ?? null })}>
              <div class="guest-face" style={{ background: `conic-gradient(${ring} ${lft * 360}deg, var(--line) 0)` }}>
                <Head i={c.i} size={36} />
              </div>
              <div class="order-text">
                {g.regular && <div class="guest-name small">★ {L(REGULARS[g.regular].name)}</div>}
                <div class="order-name">{L(DRINKS[g.order].name)}</div>
              </div>
              <div class="order-extras">
                {dairy && g.milk !== 'regular' && (
                  <span class="order-milk">
                    <MilkIcon kind={g.milk} type={dairy.type} size={18} /> {L(MILKS[g.milk].short)}
                  </span>
                )}
                {g.dessert && (
                  <span class="order-dessert">
                    + <DessertIcon d={g.dessert} size={20} />
                  </span>
                )}
                <span class={`to-go ${g.takeaway ? 'away' : 'here'}`}>{g.takeaway ? '🥤' : '☕'}</span>
              </div>
            </button>
          );
        })}
        {!counter.length && (
          <div class="order-card empty small">
            <span class="muted">{moreComing ? t('nextGuest') : '…'}</span>
            <button
              class={`btn small wipe-btn ${wipes >= 3 ? 'shiny' : ''}`}
              onClick={() => {
                tg.haptic('tap');
                setWipes(wipes + 1);
              }}
            >
              {wipes >= 3 ? `✨ ${t('wipeDone')}` : `🧽 ${t('wipe')}`}
            </button>
          </div>
        )}
      </div>

      {/* Прилавок: рецепт иконками в одну строку, чашка, «Вылить» и «Подать» */}
      <div class={`counter-bar ${canServe ? 'ready' : ''}`}>
        {sel && want ? <RecipeIcons want={want} dessert={sel.dessert ?? null} seq={seq} isDone={isDone} step={step} onRedo={redo} name={nb(L(DRINKS[sel.order].name))} /> : <div class="recipe-strip empty" />}
        <div class="bar-row">
          <div class="cup-zone">
            <CupView cup={cup} size={50} progress={progress} />
            {tray && <DessertIcon d={tray} size={26} />}
          </div>
          <div class={`step-title grow ${timer ? 'pouring' : ''}`}>
            {timer ? t('pouring', { s: Math.max(0, (timer.until - elapsed) / 1000).toFixed(1) }) : step ? stepTitle(step) : sel ? t('readyToServe') : ''}
          </div>
          <div class="counter-actions">
            <button class="btn ghost small" disabled={(!cup.vessel && !tray) || !!timer} onClick={pourOut} aria-label={t('pour')} title={t('pour')}>
              🗑
            </button>
            {sel && selected !== null && !canMake(selected) ? (
              <button class="btn serve-btn apologize-btn" onClick={apologize}>
                {t('apologize')}
              </button>
            ) : (
              <button class="btn primary serve-btn" disabled={!canServe} onClick={serve}>
                {t('serve')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Низ экрана: плитки текущего шага */}
      <div class="bottom-panel" data-step={step ?? ''} data-busy={timer ? 1 : 0}>
        <div class={`panel-body ${timer ? 'busy' : ''}`}>{DrinkPanel()}</div>
      </div>
    </div>
  );
}

/** Рецепт выбранного гостя: шаги по порядку, сделанные — ✓, текущий подсвечен. */
/** Подписи к шагам рецепта: что именно хочет гость. */
function wantItems(want: Cup) {
  const items: { id: StepId; label: string }[] = [];
  if (want.vessel) items.push({ id: 'vessel', label: L(VESSELS[want.vessel].name) });
  if (want.ice) items.push({ id: 'ice', label: t('iceWord') });
  if (want.base) items.push({ id: 'base', label: L(BASES[want.base].name) });
  if (want.flavor) items.push({ id: 'flavor', label: L(FLAVORS[want.flavor].name) });
  if (want.dairy) items.push({ id: 'dairy', label: `${want.dairy.type === 'milk' ? L(MILKS[want.dairy.kind].name) : L(MILKS[want.dairy.kind].cream)} ${want.dairy.temp === 'hot' ? '♨' : '❄'}` });
  if (want.texture) items.push({ id: 'texture', label: L(TEXTURES[want.texture]) });
  if (want.whip) items.push({ id: 'whip', label: t('whipDrink') });
  if (want.water) items.push({ id: 'water', label: t('addWater') });
  if (want.topping) items.push({ id: 'topping', label: L(TOPPINGS[want.topping].name) });
  return items;
}

/** Рецепт иконками в одну строку: ингредиент → ингредиент. Сделанные — с галочкой (тап — переделать), текущий подсвечен. */
function RecipeIcons({ want, dessert, seq, isDone, step, onRedo, name }: { want: Cup; dessert: DessertId | null; seq: SeqStep[]; isDone: (s: SeqStep) => boolean; step: SeqStep | null; onRedo: (s: SeqStep) => void; name: string }) {
  const labels = new Map<SeqStep, string>(wantItems(want).map((x) => [x.id, x.label]));
  if (dessert) labels.set('dessert', L(DESSERTS[dessert].name));
  const icon = (st: SeqStep) => {
    switch (st) {
      case 'vessel':
        return <Img name={`vessel-${want.vessel}`} size={30} />;
      case 'ice':
        return <Img name="act-ice" size={30} />;
      case 'base':
        return <Img name={`base-${want.base}`} size={30} />;
      case 'flavor':
        return <Img name={`syr-${want.flavor}`} size={30} />;
      case 'dairy':
        return (
          <span class={`ri-dairy ${want.dairy!.temp}`}>
            <MilkIcon kind={want.dairy!.kind} type={want.dairy!.type} size={28} />
            <i>{want.dairy!.temp === 'hot' ? '♨' : '❄'}</i>
          </span>
        );
      case 'texture':
        return <Img name={`tex-${want.texture}`} size={30} />;
      case 'whip':
        return <Img name="act-whip" size={30} />;
      case 'water':
        return <Img name="act-water" size={30} />;
      case 'topping':
        return <Img name={`top-${want.topping}`} size={30} />;
      case 'dessert':
        return <DessertIcon d={dessert!} size={28} />;
    }
  };
  return (
    <div class="recipe-strip recipe-icons" aria-label={name}>
      {seq.map((st, k) => (
        <>
          {k > 0 && <span class="ri-arrow">›</span>}
          <button class={`ri-step ${isDone(st) ? 'done' : ''} ${step === st ? 'now' : ''} ${isDone(st) && (st === 'vessel' || st === 'base') ? 'fixed' : ''}`} onClick={() => onRedo(st)} title={labels.get(st)} aria-label={labels.get(st)}>
            {icon(st)}
            {isDone(st) && <b class="ri-check">✓</b>}
          </button>
        </>
      ))}
    </div>
  );
}

/** Сетка плиток делит всё место под прилавком: ряды сжимаются, чтобы всё влезло без прокрутки (но не выше 112 px). */
function gs(n: number, cols: number, head = false) {
  const rows = Math.max(1, Math.ceil(n / cols));
  return { gridTemplateRows: `${head ? 'auto ' : ''}repeat(${rows}, minmax(0, 1fr))`, maxHeight: `${rows * 112 + (head ? 26 : 0)}px` };
}

const PAGE = 8;

function loadShift(key: string): { results: [number, GuestResult][]; arrivedAt: [number, number][]; lastArrived: number | null; stock: Record<StockId, number>; streak: number; coins: number } | null {
  try {
    // сохранения других смен больше не нужны
    for (const k of Object.keys(localStorage)) if (k.startsWith('cft:shift:') && k !== key) localStorage.removeItem(k);
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function clearShift(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ничего */
  }
}
/** Короткие заголовки шагов для прилавка. */
function stepTitle(st: SeqStep): string {
  if (st === 'dessert') return t('dessertTitle');
  if (st === 'dairy') return t('dairyTitle');
  return L(STEP_NAMES[st]);
}
const TOUR_MAX_MS = 45_000;
const FIRST_GUEST_MS = 800;
const NEXT_GUEST_GAP_MS = 1500;
/** Следующий гость — когда у предыдущего осталось 70 % терпения (прошло 30 %). */
const NEXT_GUEST_AT = 0.3;
const TOUR: { sel: string; text: string }[] = [
  { sel: '.cs-bubble', text: 'tour1' },
  { sel: '.recipe-strip', text: 'tour2' },
  { sel: '.bottom-panel', text: 'tour3' },
  { sel: '.counter-actions', text: 'tour4' },
];
function wantTour(): boolean {
  try {
    if (localStorage.getItem('cft:tour:force')) return true;
    if (navigator.webdriver) return false; // автотесты и боты — без тура
    return !localStorage.getItem('cft:tour:shift');
  } catch {
    return false;
  }
}

/** Подсказка тура: подсвечивает элемент и стоит под ним (или над ним, если внизу нет места). */
function TourTip({ step, onNext, onSkip }: { step: number; onNext: () => void; onSkip: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    const el = document.querySelector(TOUR[step].sel);
    el?.classList.add('tour-hl');
    setRect(el ? el.getBoundingClientRect() : null);
    return () => el?.classList.remove('tour-hl');
  }, [step]);
  const below = !rect || rect.bottom < window.innerHeight * 0.6;
  const style = rect ? (below ? { top: `${rect.bottom + 10}px` } : { bottom: `${window.innerHeight - rect.top + 10}px` }) : { top: '30%' };
  return (
    <>
      <div class="tour-dim" />
      <div class={`tour-tip ${below ? 'below' : 'above'}`} style={style}>
        <div class="tour-text">{t(TOUR[step].text)}</div>
        <div class="row gap">
          <button class="btn ghost small" onClick={onSkip}>
            {t('tourSkip')}
          </button>
          <span class="grow muted small">
            {step + 1}/{TOUR.length}
          </span>
          <button class="btn primary small" onClick={onNext}>
            {step + 1 >= TOUR.length ? t('tourGo') : t('tourNext')}
          </button>
        </div>
      </div>
    </>
  );
}
