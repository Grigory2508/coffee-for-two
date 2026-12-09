import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { advance, type ShiftSummary } from '../core/engine';
import { GameError, type CafeState, type Command, type GuestResult, type LogEntry, type ShiftPlan } from '../core/types';
import { L, lang, setLang, t, type Lang } from '../i18n';
import { makeBackend, parseInviteParam, pendingInvite, type CafePeek, type Invite } from '../net/backend';
import { CONFIG, DRINKS, ROLES, type DrinkId, type Role } from '../core/content';
import { identify, track } from '../platform/analytics';
import { now as clockNow, resetTime, skipTime, timeOffset } from '../platform/clock';
import { config } from '../platform/config';
import { getIdentity } from '../platform/identity';
import { tg } from '../platform/telegram';
import { CafeArt, UiIcon, art } from './icons';
import { describeLog, GameCtx, timeAgo, useGame, type Game } from './game';
import { CafeInfoTab, CounterTab, Header, OfficeTab, RoomTab, ShiftResult, TeamTab, teamBadge } from './screens';
import { RatingsTab } from './social';
import { BrandEditor, LogoView } from './logo';
import { DEFAULT_LOGO, cleanCafeName, type Logo } from '../core/content';
import { digestFor, getPlayer, vitalsNow } from '../core/engine';
import { lowStock } from './stock';
import { Shift } from './Shift';
import { Avatar, HeroPanel, withHeroView } from './hero';
import type { ShiftEvent } from '../core/shiftlog';
import { streakStatus } from '../core/chests';
import type { HeroCommand, HeroState } from '../core/hero';
import { orderPlan } from './orders';
import { ORDER_CLIENTS } from '../core/orders';
import { celebrationFor, CelebrateView, type Celebration } from './celebrate';

type Tab = 'work' | 'cafe' | 'home' | 'hero' | 'top' | 'team';
type Phase =
  | { kind: 'loading' }
  /** Сервер не ответил: не показываем «Откройте кофейню», чтобы игрок не решил, что кофейня пропала. */
  | { kind: 'offline'; error: string }
  | { kind: 'welcome' }
  | { kind: 'invite'; invite: Invite; peek: CafePeek | null }
  | { kind: 'pending'; invite: Invite; peek: CafePeek | null }
  | { kind: 'game' };

function errorText(e: unknown): string {
  if (e instanceof GameError) {
    const key = `err_${e.code}`;
    const params = { ...(e.params ?? {}) } as Record<string, string | number>;
    if (typeof params.drink === 'string' && DRINKS[params.drink as DrinkId]) params.drink = L(DRINKS[params.drink as DrinkId].name);
    const s = t(key, params);
    return s === key ? t('err_unknown') : s;
  }
  console.error(e);
  return t('err_unknown');
}

export function App() {
  const me = useMemo(getIdentity, []);
  const backend = useMemo(() => makeBackend(me), [me]);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [state, setState] = useState<CafeState | null>(null);
  const [hero, setHero] = useState<HeroState | null>(null);
  const [soloHero, setSoloHero] = useState<false | 'profile' | 'home'>(false);
  const [now, setNow] = useState(clockNow());
  const [tab, setTab] = useState<Tab>('work');
  // «Пока тебя не было» — один раз при входе, живые события его не открывают
  const [digestItems, setDigestItems] = useState<LogEntry[] | null>(null);
  const [shift, setShift] = useState<ShiftPlan | null>(null);
  // Сборка заказа: id заказа и ключ, чтобы после каждой партии начать с чистой стойки
  const [assembling, setAssembling] = useState<{ id: string; k: number } | null>(null);
  const asmRef = useRef<{ k: number; plan: ShiftPlan; lineOf: number[] } | null>(null);
  const [result, setResult] = useState<{ summary: ShiftSummary; total: number } | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [askWrite, setAskWrite] = useState(false);
  const toastTimer = useRef<number>(0);
  const [celeb, setCeleb] = useState<Celebration | null>(null);
  const celebTimer = useRef<number>(0);

  const toast = useCallback((text: string) => {
    setToastText(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(null), 2600);
  }, []);

  // запуск
  useEffect(() => {
    identify(me.id);
    const start = tg.startParam();
    const invite = parseInviteParam(start);
    track('session_start', { source: invite ? 'partner_card' : start === 'bot' ? 'bot_message' : 'direct', inTelegram: tg.inTelegram, mode: backend.mode });
    (async () => {
      try {
        const s = await backend.load();
        backend.hero().then(setHero).catch(() => undefined);
        if (s) pendingInvite.set(null);
        // Ссылка-приглашение важнее отложенной заявки; без ссылки — проверяем отложенную
        const inv = invite ?? (!s ? parseInviteParam(pendingInvite.get()) : null);
        if (inv && (!s || s.code !== inv.code)) {
          const peek = await backend.peek(inv).catch(() => null);
          if (invite) track('invite_opened', { found: !!peek, full: !!peek?.full, expired: !!peek?.expired });
          if (peek?.isMember) {
            const st = await backend.enter(inv);
            if (st) {
              pendingInvite.set(null);
              setState(st);
              setPhase({ kind: 'game' });
              return;
            }
          }
          if (!s) {
            setPhase(peek?.application ? { kind: 'pending', invite: inv, peek } : { kind: 'invite', invite: inv, peek });
            return;
          }
          // У игрока уже есть кофейня: в MVP одна кофейня на игрока
        }
        if (s) {
          setState(s);
          setPhase({ kind: 'game' });
        } else setPhase({ kind: 'welcome' });
      } catch (e) {
        setPhase({ kind: 'offline', error: errorText(e) });
      }
    })();
  }, []);

  // Ожидание одобрения: опрашиваем кофейню, пока заявка висит
  useEffect(() => {
    if (phase.kind !== 'pending') return;
    const inv = phase.invite;
    let stop = false;
    const tick = async () => {
      const peek = await backend.peek(inv).catch(() => null);
      if (stop) return;
      if (peek?.isMember) {
        const st = await backend.enter(inv);
        if (st && !stop) {
          pendingInvite.set(null);
          tg.haptic('success');
          track('partner_joined', { role: peek.staff.find((x) => x.name === me.name)?.role ?? '' });
          setState(st);
          setPhase({ kind: 'game' });
        }
        return;
      }
      setPhase({ kind: 'pending', invite: inv, peek });
    };
    const id = window.setInterval(tick, backend.mode === 'local' ? 3000 : 15000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [phase.kind, backend]);

  useEffect(() => backend.subscribe((s) => setState(s)), [backend]);

  useEffect(() => {
    if (phase.kind !== 'game' || !state || digestItems !== null) return;
    setDigestItems(digestFor(state, me.id).slice(-6));
  }, [phase.kind, state]);

  // Игрока убрали из команды (или он вышел в другой вкладке) — возвращаем на старт
  const removed = phase.kind === 'game' && !!state && !state.players.some((p) => p.id === me.id);
  useEffect(() => {
    if (!removed) return;
    void backend.leave().catch(() => undefined);
    setShift(null);
    setResult(null);
    setTab('cafe');
    setState(null);
    setPhase({ kind: 'welcome' });
    toast(t('removedToast'));
  }, [removed]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(clockNow()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Вид «прокрученного» до текущего момента состояния (энергия, кот, NPC) без записи
  const view = useMemo(() => (state ? withHeroView(advance(state, now), hero, me.id) : null), [state, now, hero]);

  const heroSend = useCallback(
    async (cmd: HeroCommand, opts?: { quiet?: boolean }) => {
      try {
        const r = await backend.heroSend(cmd);
        setHero(r.hero);
        // Новое имя сразу видят коллеги: любое действие в кофейне переносит его из героя
        if ((cmd.type === 'heroRename' || cmd.type === 'heroAvatar') && phase.kind === 'game') void sendRef.current?.({ type: 'seen' }, { quiet: true });
        return r;
      } catch (e) {
        if (opts?.quiet) return null;
        tg.haptic('error');
        toast(errorText(e));
        return null;
      }
    },
    [backend, phase.kind],
  );
  const sendRef = useRef<((c: Command, o?: { quiet?: boolean }) => Promise<unknown>) | null>(null);

  const send = useCallback(
    async (cmd: Command, opts?: { quiet?: boolean }) => {
      try {
        const r = await backend.send(cmd);
        setState(r.state);
        if (r.hero) setHero(r.hero);
        setNow(clockNow());
        const c = celebrationFor(cmd);
        if (c) {
          tg.haptic('success');
          setCeleb(c);
          window.clearTimeout(celebTimer.current);
          celebTimer.current = window.setTimeout(() => setCeleb(null), 2200);
        }
        return r;
      } catch (e) {
        if (opts?.quiet) return null;
        tg.haptic('error');
        toast(errorText(e));
        return null;
      }
    },
    [backend],
  );
  sendRef.current = send;

  async function startShift() {
    const r = await send({ type: 'startShift' });
    if (r?.shiftPlan) {
      track('shift_started', { resumed: !!state?.activeShifts[me.id] });
      setShift(r.shiftPlan);
    }
  }

  async function startAssembly(id: string) {
    const r = await send({ type: 'startAssembly' });
    if (r) {
      track('order_assembly', { id });
      setAssembling({ id, k: clockNow() });
    }
  }

  async function shipBatch(id: string, items: { line: number; n: number }[], wasted: Record<string, number>) {
    const r = await send({ type: 'shipBatch', id, items, wasted });
    if (!r) return false;
    track('order_batch_shipped', { id, n: items.reduce((a, x) => a + x.n, 0), done: !!r.orderDone });
    if (r.orderDone) {
      setAssembling(null);
      void send({ type: 'endAssembly' }, { quiet: true });
      tg.haptic('success');
      setCeleb({ icon: ORDER_CLIENTS[r.orderDone.client as keyof typeof ORDER_CLIENTS]?.icon ?? '📦', title: t('orderDoneTitle'), sub: t('orderDoneSub', { r: r.orderDone.reward, s: r.orderDone.salary }) });
      window.clearTimeout(celebTimer.current);
      celebTimer.current = window.setTimeout(() => setCeleb(null), 3200);
    } else {
      toast(t('batchShipped'));
      setAssembling({ id, k: clockNow() });
    }
    return true;
  }

  async function finishShift(results: GuestResult[], cleanliness: number, log?: ShiftEvent[]) {
    const plan = shift;
    const r = await send({ type: 'finishShift', results, cleanliness, log });
    setShift(null);
    if (r?.summary) document.body.dataset.shiftVerified = String(r.summary.verified);
    if (r?.summary && plan) {
      track('shift_finished', { ...r.summary, beats: r.summary.beats.length });
      setResult({ summary: r.summary, total: plan.guests.length });
      maybeAskWrite();
    }
  }

  function maybeAskWrite() {
    if (!tg.inTelegram) return;
    try {
      if (localStorage.getItem('cft:writeAsked') === '1') return;
    } catch {
      /* ignore */
    }
    if (tg.allowsWrite()) return;
    setAskWrite(true);
  }

  async function onWriteAnswer(allow: boolean) {
    setAskWrite(false);
    try {
      localStorage.setItem('cft:writeAsked', '1');
    } catch {
      /* ignore */
    }
    if (!allow) {
      track('write_access', { result: 'later' });
      return;
    }
    const ok = await tg.requestWriteAccess();
    track('write_access', { result: ok ? 'allowed' : 'denied' });
  }

  // ---------- экраны до игры ----------

  if (phase.kind === 'loading') return <div class="splash">{t('loading')}</div>;

  if (phase.kind === 'offline')
    return (
      <div class="app offline-screen">
        <div class="card center">
          <div class="offline-ico">☕</div>
          <h2>{t('offlineTitle')}</h2>
          <p class="muted small">{t('offlineText')}</p>
          <p class="muted tiny">{phase.error}</p>
          <button class="btn primary wide" onClick={() => location.reload()}>
            {t('offlineRetry')}
          </button>
        </div>
      </div>
    );

  if (phase.kind === 'welcome' && soloHero && hero)
    return (
      <div class="app solo-hero">
        <header class="solo-head">
          <button class="btn small ghost" onClick={() => setSoloHero(false)}>
            ← {t('backToStart')}
          </button>
        </header>
        <HeroPanel hero={hero} heroSend={heroSend} state={null} backend={backend} now={now} wallet={hero.wallet} />
        {toastText && <div class="toast">{toastText}</div>}
      </div>
    );

  if (phase.kind === 'welcome')
    return (
      <Welcome
        hero={hero}
        onHero={async (part: 'profile' | 'home') => {
          // Герой мог не загрузиться при старте (сеть) — пробуем ещё раз
          if (!hero) {
            const h = await backend.hero().catch(() => null);
            if (!h) return toast(t('heroLoadFail'));
            setHero(h);
          }
          setSoloHero(part);
          if (part === 'home') window.setTimeout(() => document.querySelector('.hero-home-card')?.scrollIntoView({ block: 'start' }), 60);
          else window.scrollTo(0, 0);
        }}
        onCreate={async (name, role, logo) => {
          try {
            const s = await backend.create(name, lang() === 'ru' ? 'Сосед Артур' : 'Neighbour Arthur', role, logo);
            track('cafe_created', { role });
            setState(s);
            setPhase({ kind: 'game' });
          } catch (e) {
            toast(errorText(e));
          }
        }}
        toastText={toastText}
      />
    );

  if (phase.kind === 'invite')
    return (
      <Invite
        peek={phase.peek}
        onApply={async (role) => {
          try {
            await backend.apply(phase.invite, role);
            pendingInvite.set(`cafe_${phase.invite.code}_${phase.invite.key}`);
            track('application_sent', { role });
            const peek = await backend.peek(phase.invite).catch(() => null);
            if (peek?.isMember) {
              // Единственный сотрудник мог одобрить мгновенно (или это повторный вход)
              const st = await backend.enter(phase.invite);
              if (st) {
                pendingInvite.set(null);
                setState(st);
                setPhase({ kind: 'game' });
                return;
              }
            }
            setPhase({ kind: 'pending', invite: phase.invite, peek });
            maybeAskWrite();
          } catch (e) {
            toast(errorText(e));
          }
        }}
        onOwn={() => setPhase({ kind: 'welcome' })}
        toastText={toastText}
      />
    );

  if (phase.kind === 'pending')
    return (
      <>
        <Pending
          peek={phase.peek}
          onCancel={async () => {
            await backend.cancelApplication(phase.invite).catch(() => undefined);
            pendingInvite.set(null);
            track('application_cancelled', {});
            setPhase({ kind: 'welcome' });
          }}
          onOwn={() => {
            pendingInvite.set(null);
            setPhase({ kind: 'welcome' });
          }}
          toastText={toastText}
        />
        {askWrite && <WriteAccessModal onAnswer={onWriteAnswer} />}
      </>
    );

  if (!view || !state || removed) return <div class="splash">{t('loading')}</div>;

  const game: Game = {
    state: view,
    me,
    now,
    backend,
    send,
    hero,
    heroSend,
    toast,
    refresh: async () => {
      const st = await backend.load().catch(() => null);
      if (st) setState(st);
      backend.hero().then(setHero).catch(() => undefined);
    },
    onLeft: () => {
      setShift(null);
      setResult(null);
      setTab('work');
      setState(null);
      setPhase({ kind: 'welcome' });
    },
  };

  const asmPlan = asmRef.current;
  const meP = getPlayer(view, me.id);
  const isManager = meP?.role === 'manager';
  const tBadge = teamBadge(view, me.id);
  const heroBadge = hero && !streakStatus(hero, now).opened ? 1 : 0;
  const lowN = isManager ? lowStock(view).length : 0;
  const canAgain = !!meP && vitalsNow(view, meP, now).energy >= vitalsNow(view, meP, now).shiftCost;
  const go = (id: Tab) => {
    tg.haptic('select');
    setTab(id);
    window.scrollTo(0, 0);
  };

  return (
    <GameCtx.Provider value={game}>
      <div class="app">
        {shift ? (
          <Shift plan={shift} onDone={finishShift} />
        ) : assembling && view.orders.active.some((o) => o.id === assembling.id) ? (
          (() => {
            const job = view.orders.active.find((o) => o.id === assembling.id)!;
            // план сборки фиксируется на подход: после каждой партии — новый ключ и новый план
            const { plan, lineOf } = asmPlan && asmPlan.k === assembling.k ? asmPlan : orderPlan(job, assembling.k);
            if (!asmPlan || asmPlan.k !== assembling.k) asmRef.current = { k: assembling.k, ...orderPlan(job, assembling.k) };
            return (
              <Shift
                key={assembling.k}
                plan={plan}
                onDone={() => undefined}
                order={{
                  job,
                  lineOf,
                  onShip: (items, wasted) => shipBatch(job.id, items, wasted as Record<string, number>),
                  onExit: () => {
                    setAssembling(null);
                    void send({ type: 'endAssembly' }, { quiet: true });
                  },
                }}
              />
            );
          })()
        ) : (
          <>
            <Header
              onRating={() => go('top')}
              onAlert={() => go(isManager ? 'work' : 'team')}
              extra={config.debug ? <DebugPanel onReset={() => location.reload()} /> : null}
            />
            <main>
              {result ? (
                <ShiftResult
                  summary={result.summary}
                  total={result.total}
                  canAgain={canAgain}
                  onAgain={() => {
                    setResult(null);
                    void startShift();
                  }}
                  onClose={() => setResult(null)}
                />
              ) : (
                <>
                  {tab === 'work' && (isManager ? <OfficeTab /> : <CounterTab onStartShift={startShift} onAssemble={startAssembly} />)}
                  {tab === 'cafe' && <CafeInfoTab onAssemble={startAssembly} />}
                  {tab === 'home' && <RoomTab />}
                  {tab === 'hero' && hero && <HeroPanel hero={hero} heroSend={heroSend} state={view} backend={backend} now={now} wallet={view.players.find((p) => p.id === me.id)?.wallet ?? hero.wallet} />}
                  {tab === 'top' && <RatingsTab />}
                  {tab === 'team' && <TeamTab />}
                </>
              )}
            </main>
            {!result && (
              <nav class="tabs">
                {(
                  [
                    ['work', isManager ? 'office:📋' : 'counter:☕', isManager ? t('tabOffice') : t('tabCounter'), lowN],
                    ['cafe', 'cafe:🏪', t('tabCafe'), 0],
                    ['home', 'home:🏠', t('tabHome'), 0],
                    ['top', 'top:🏆', t('tabTop'), 0],
                    ['team', 'team:💬', t('tabTeam'), tBadge],
                    ['hero', 'hero:🧑‍🍳', t('tabHero'), heroBadge],
                  ] as [Tab, string, string, number][]
                ).map(([id, icon, label, badge]) => (
                  <button class={`tab-btn ${tab === id ? 'on' : ''}`} onClick={() => go(id)}>
                    <span class="tab-icon">
                      <UiIcon name={icon.split(':')[0]} emoji={icon.split(':')[1]} size={26} />
                      {badge > 0 && <span class="badge">{badge}</span>}
                    </span>
                    <span class="tab-label">{label}</span>
                  </button>
                ))}
              </nav>
            )}
            {!!digestItems?.length && !result && (
              <div class="sheet-bg" onClick={() => setDigestItems([])}>
                <div class="sheet" onClick={(e) => e.stopPropagation()}>
                  <div class="sheet-grip" />
                  <h3>📬 {t('whileAway')}</h3>
                  <ul class="log">
                    {digestItems.map((d) => (
                      <li>
                        <span class="muted small">{timeAgo(now, d.at)}</span> {describeLog(view, d)}
                      </li>
                    ))}
                  </ul>
                  <button
                    class="btn primary wide"
                    onClick={() => {
                      setDigestItems([]);
                      void send({ type: 'seen' }, { quiet: true });
                    }}
                  >
                    {t('gotIt')}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {askWrite && <WriteAccessModal onAnswer={onWriteAnswer} />}
        {toastText && <div class="toast">{toastText}</div>}
        {celeb && <CelebrateView c={celeb} onClose={() => setCeleb(null)} />}
      </div>
    </GameCtx.Provider>
  );
}

// ---------- онбординг ----------

function Welcome({ onCreate, toastText, onHero, hero }: { onCreate: (name: string, role: Role, logo: Logo) => void; toastText: string | null; onHero?: (part: 'profile' | 'home') => void; hero?: HeroState | null }) {
  const [name, setName] = useState(t('cafeNameDefault'));
  const [logo, setLogo] = useState<Logo>(randomLogo);
  const [role, setRole] = useState<Role>('barista');
  const [brand, setBrand] = useState(false);
  const valid = !!cleanCafeName(name);
  return (
    <div class="app onboarding">
      <CafeArt />
      <div class="onb-body">
        {onHero && (
          <div class="hero-entry-row">
            <button class="hero-entry" onClick={() => onHero('profile')}>
              <Avatar n={hero?.avatar} name={hero?.name || '?'} size={44} />
              <span class="grow">
                <b>{hero?.name || t('myHero')}</b>
                <span class="muted small">{t('heroEntryHint')}</span>
              </span>
              <span class="hero-entry-go">›</span>
            </button>
            <button class="hero-entry home-entry" onClick={() => onHero('home')} aria-label={t('myHome')}>
              <img src={art('ic-home')} alt="" draggable={false} />
              <b class="small">{t('myHome')}</b>
            </button>
          </div>
        )}
        <h1>{t('welcomeTitle')}</h1>
        <p class="muted">{t('welcomeText')}</p>
        <label class="small">{t('cafeNameLabel')}</label>
        {brand ? (
          <BrandEditor
            name={name}
            logo={logo}
            onChange={(n, l) => {
              setName(n);
              setLogo(l);
            }}
          />
        ) : (
          <div class="onb-name">
            <button class="onb-logo" onClick={() => setLogo(randomLogo())} aria-label={t('logoShuffle')} title={t('logoShuffle')}>
              <LogoView logo={logo} size={56} />
              <i>🎲</i>
            </button>
            <input class="input grow" value={name} maxLength={24} placeholder={t('cafeNamePh')} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <span class="char-count">{name.length}/24</span>
          </div>
        )}
        {!valid && name.trim() && <div class="small danger-text">{t('err_bad_name')}</div>}
        {!brand && (
          <button class="btn ghost small" onClick={() => setBrand(true)}>
            🎨 {t('brandCustomize')}
          </button>
        )}
        <label class="small">{t('roleChoose')}</label>
        <div class="role-cards">
          {(['barista', 'manager'] as Role[]).map((r) => (
            <button class={`role-card ${role === r ? 'on' : ''}`} onClick={() => setRole(r)}>
              <span class="role-icon"><UiIcon name={r} emoji={ROLES[r].icon} size={34} /></span>
              <b>{L(ROLES[r].name)}</b>
              <span class="muted small">{L(ROLES[r].desc)}</span>
            </button>
          ))}
        </div>
        <p class="muted small">{t('roleChooseHint')}</p>
        <div class="sticky-cta">
          {!name.trim() && <div class="small muted center">{t('nameNeeded')}</div>}
          <button class="btn primary big wide" disabled={!valid} onClick={() => onCreate(name.trim(), role, logo)}>
            {t('openCafe')}
          </button>
        </div>
      </div>
      {toastText && <div class="toast">{toastText}</div>}
    </div>
  );
}

function Invite({ peek, onApply, onOwn, toastText }: { peek: CafePeek | null; onApply: (role: Role) => void; onOwn: () => void; toastText: string | null }) {
  const ok = !!peek && !peek.full && !peek.expired;
  const [role, setRole] = useState<Role | null>(null);
  // По умолчанию — роль, где людей меньше всего (обычно ту, что прикрывает сосед)
  const byNeed = [...(peek?.freeRoles ?? [])].sort((x, y) => (peek?.staff.filter((p) => p.role === x).length ?? 0) - (peek?.staff.filter((p) => p.role === y).length ?? 0));
  const chosen = role && peek?.freeRoles.includes(role) ? role : (byNeed[0] ?? null);
  const [busy, setBusy] = useState(false);
  return (
    <div class="app onboarding">
      <CafeArt />
      <div class="onb-body">
        <h1>💌 {t('inviteTitle')}</h1>
        {peek && <CafeSign peek={peek} />}
        {ok && <p>{t('inviteText', { name: peek.owner, cafe: peek.name })}</p>}
        {ok && peek.staff.length > 0 && (
          <div class="team-mini">
            {peek.staff.map((p) => (
              <span class="chip">
                {ROLES[p.role].icon} {p.name}
              </span>
            ))}
          </div>
        )}
        {ok && (
          <>
            <label class="small">{t('chooseRole')}</label>
            <div class="role-cards">
              {(['barista', 'manager'] as Role[]).map((r) => {
                const n = peek.staff.filter((p) => p.role === r).length;
                const free = peek.freeRoles.includes(r);
                return (
                  <button class={`role-card ${chosen === r ? 'on' : ''}`} disabled={!free} onClick={() => setRole(r)}>
                    <span class="role-icon"><UiIcon name={r} emoji={ROLES[r].icon} size={34} /></span>
                    <b>{L(ROLES[r].name)}</b>
                    <span class="muted small">{L(ROLES[r].desc)}</span>
                    <span class="small">{t('roleSlots', { n, max: CONFIG.roleMax[r] })}</span>
                  </button>
                );
              })}
            </div>
            <p class="muted small">{t('applyHint')}</p>
          </>
        )}
        {peek?.full && <p class="muted">{t('inviteFull')}</p>}
        {peek?.expired && !peek.full && <p class="muted">{t('inviteExpired')}</p>}
        {!peek && <p class="muted">{t('inviteNotFound')}</p>}
        {ok && chosen && (
          <button
            class="btn primary big wide"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onApply(chosen);
              setBusy(false);
            }}
          >
            {t('applySend')}
          </button>
        )}
        <button class="btn ghost wide" onClick={onOwn}>
          {t('openOwn')}
        </button>
      </div>
      {toastText && <div class="toast">{toastText}</div>}
    </div>
  );
}

function Pending({ peek, onCancel, onOwn, toastText }: { peek: CafePeek | null; onCancel: () => void; onOwn: () => void; toastText: string | null }) {
  const app = peek?.application;
  return (
    <div class="app onboarding">
      <CafeArt />
      <div class="onb-body">
        <h1>⏳ {t('pendingTitle')}</h1>
        {peek && <CafeSign peek={peek} />}
        {app && peek ? (
          <>
            <p>{t('pendingText', { cafe: peek.name, role: L(ROLES[app.role].name), n: app.approvals, m: app.needed })}</p>
            {app.waitingFor?.length > 0 && (
              <div class="pending-who">
                <span class="pending-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                {t('pendingWho', { names: app.waitingFor.join(', ') })}
              </div>
            )}
            <div class="progress">
              <div class="progress-fill" style={{ width: `${Math.round((100 * app.approvals) / Math.max(1, app.needed))}%` }} />
            </div>
            <p class="muted small">{t('pendingHint')}</p>
            <button class="btn ghost wide" onClick={onCancel}>
              {t('pendingCancel')}
            </button>
          </>
        ) : (
          <>
            <p class="muted">{t('pendingGone')}</p>
            <button class="btn primary wide" onClick={onOwn}>
              {t('openOwn')}
            </button>
          </>
        )}
      </div>
      {toastText && <div class="toast">{toastText}</div>}
    </div>
  );
}

function WriteAccessModal({ onAnswer }: { onAnswer: (allow: boolean) => void }) {
  return (
    <div class="modal-bg">
      <div class="modal">
        <div class="modal-icon">🐈📬</div>
        <h3>{t('writeTitle')}</h3>
        <p class="muted">{t('writeText')}</p>
        <button class="btn primary wide" onClick={() => onAnswer(true)}>
          {t('writeAllow')}
        </button>
        <button class="btn ghost wide" onClick={() => onAnswer(false)}>
          {t('writeLater')}
        </button>
      </div>
    </div>
  );
}

// ---------- отладка ----------

function DebugPanel({ onReset }: { onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const { send, state, backend } = useGame();
  const H = 3600_000;
  if (!open)
    return (
      <button class="debug-fab" onClick={() => setOpen(true)} aria-label={t('debug')}>
        🛠
      </button>
    );
  const off = timeOffset();
  const partnerUrl = (() => {
    const u = new URL(location.href);
    u.search = '';
    u.searchParams.set('startapp', `cafe_${state.code}_${state.inviteKey}`);
    u.searchParams.set('as', `staff${state.players.length + state.applications.length + 1}`);
    return u.toString();
  })();
  return (
    <div class="debug">
      <div class="row">
        <b class="grow">🛠 {t('debug')}</b>
        <button class="link" onClick={() => setOpen(false)}>
          ✕
        </button>
      </div>
      <div class="muted small">
        {t('debugTime', { t: `${Math.round(off / 60_000)} min` })} · {backend.mode} · {state.code}
      </div>
      {backend.mode === 'local' && (
      <div class="chips">
        {[
          ['+1h', H],
          ['+4h', 4 * H],
          ['+1d', 24 * H],
          ['+1w', 7 * 24 * H],
        ].map(([label, ms]) => (
          <button
            class="chip"
            onClick={() => {
              skipTime(ms as number);
              send({ type: 'seen' });
            }}
          >
            {t('debugSkip')} {label}
          </button>
        ))}
        <button
          class="chip"
          onClick={() => {
            resetTime();
            location.reload();
          }}
        >
          {t('debugResetTime')}
        </button>
      </div>
      )}
      <div class="chips">
        <button class="chip" onClick={() => send({ type: 'debugRefill' })}>
          {t('debugRefill')}
        </button>
        {Object.values(state.home.rooms).some((r) => !r.open) && (
          <button class="chip" onClick={() => send({ type: 'debugUnlockRoom' })}>
            {t('debugUnlockRoom')}
          </button>
        )}
        {backend.mode === 'local' && (
          <a class="chip" href={partnerUrl} target="_blank" rel="noopener">
            {t('debugPartner')}
          </a>
        )}
        {(['ru', 'en'] as Lang[]).map((l) => (
          <button
            class={`chip ${lang() === l ? 'on' : ''}`}
            onClick={() => {
              setLang(l, true);
              location.reload();
            }}
          >
            {l.toUpperCase()}
          </button>
        ))}
        <button
          class="chip danger"
          onClick={async () => {
            if (!confirm(t('debugResetConfirm'))) return;
            await backend.leave();
            if (backend.mode === 'local') {
              Object.keys(localStorage)
                .filter((k) => k.startsWith('cft:'))
                .forEach((k) => localStorage.removeItem(k));
              try {
                sessionStorage.clear();
              } catch {
                /* ignore */
              }
            }
            onReset();
          }}
        >
          {t('debugReset')}
        </button>
      </div>
    </div>
  );
}

/** Вывеска кофейни на экранах приглашения и ожидания. */
function CafeSign({ peek }: { peek: CafePeek }) {
  return (
    <div class="cafe-sign card">
      <LogoView logo={peek.logo ?? DEFAULT_LOGO} size={56} />
      <div>
        <b>{peek.name}</b>
        <div class="muted small">{t('signOwner', { name: peek.owner })}</div>
      </div>
    </div>
  );
}

/** Случайная, но опрятная вывеска для новой кофейни: значок из базовых и контрастная пара цветов. */
function randomLogo(): Logo {
  const pairs: [number, number][] = [[0, 6], [1, 6], [3, 6], [4, 13], [7, 13], [8, 6], [11, 13], [12, 13], [5, 13], [2, 5]];
  const r = (n: number) => Math.floor(Math.random() * n);
  const [bg, fg] = pairs[r(pairs.length)];
  return { ...DEFAULT_LOGO, shape: r(3), bg, fg, icon: r(8) };
}
