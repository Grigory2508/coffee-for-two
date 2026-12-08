// Вывеска (название + логотип), декор зала, магазин самоцветов и рейтинги.
import { useEffect, useState } from 'preact/hooks';
import { CONFIG, GEMS, GEM_PACKS, cleanCafeName, type Logo } from '../core/content';
import { getPlayer, humans, weekId } from '../core/engine';
import type { Ratings, RatingRow } from '../net/backend';
import { fmtNum, L, t } from '../i18n';
import { BrandEditor, LogoView } from './logo';
import { playerName, timeAgo, useGame } from './game';
import type { CafeCard, CityEvent } from '../core/social';
import { TIP_AMOUNT } from '../core/heroRules';
import { HallScene } from './hall';
import { Avatar } from './hero';
import { PetPortrait } from './art';
import { StarRow } from './orders';

// ---------- вывеска ----------

export function BrandCard({ onShop }: { onShop: () => void }) {
  const { state, me, send } = useGame();
  const p = getPlayer(state, me.id)!;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(state.name);
  const [logo, setLogo] = useState<Logo>(state.logo);
  const humanManagers = humans(state).filter((h) => h.role === 'manager');
  const canSubmit = humanManagers.length ? p.role === 'manager' : true;
  const voting = state.brands.find((b) => b.status === 'voting');
  const valid = !!cleanCafeName(name);

  async function propose() {
    const r = await send({ type: 'proposeBrand', name, logo });
    if (r) setEditing(false);
  }

  return (
    <div class="card brand-card">
      <div class="row gap">
        <LogoView logo={state.logo} size={56} />
        <div class="grow">
          <div class="card-title">{state.name}</div>
          <div class="muted small">{t('brandHint', { cost: CONFIG.brandCost })}</div>
        </div>
      </div>

      {state.brands.map((b) => {
        const mine = b.approvals.includes(me.id);
        const left = humans(state).filter((h) => !b.approvals.includes(h.id));
        return (
          <div class={`brand-prop ${b.status}`}>
            <LogoView logo={b.logo} size={40} />
            <div class="grow">
              <b>{b.name}</b>
              <div class="muted tiny">
                {t('brandBy', { name: playerName(state, b.by) })}
                {b.status === 'voting' && ` · ${t('brandWaiting', { names: left.map((h) => h.name).join(', ') || '—' })}`}
              </div>
              <div class="row gap wrap">
                {b.status === 'draft' && canSubmit && (
                  <button class="btn small primary" disabled={!!voting} onClick={() => (p.gems < CONFIG.brandCost ? onShop() : send({ type: 'submitBrand', id: b.id }))}>
                    {t('brandSubmit', { cost: CONFIG.brandCost })}
                  </button>
                )}
                {b.status === 'draft' && !canSubmit && <span class="muted tiny">{t('brandManagerSubmits')}</span>}
                {b.status === 'draft' && (b.by === me.id || p.role === 'manager') && (
                  <button class="btn small ghost" onClick={() => send({ type: 'dropBrand', id: b.id })}>
                    {t('remove')}
                  </button>
                )}
                {b.status === 'voting' && !mine && (
                  <>
                    <button class="btn small primary" onClick={() => send({ type: 'voteBrand', id: b.id, yes: true })}>
                      👍 {t('brandYes')}
                    </button>
                    <button class="btn small ghost" onClick={() => send({ type: 'voteBrand', id: b.id, yes: false })}>
                      👎 {t('brandNo')}
                    </button>
                  </>
                )}
                {b.status === 'voting' && mine && <span class="tag">{t('brandVoted')}</span>}
              </div>
            </div>
          </div>
        );
      })}

      {editing ? (
        <>
          <BrandEditor
            name={name}
            logo={logo}
            onChange={(n, l) => {
              setName(n);
              setLogo(l);
            }}
          />
          <div class="row gap">
            <button class="btn ghost" onClick={() => setEditing(false)}>
              {t('cancel')}
            </button>
            <button class="btn primary grow" disabled={!valid || state.brands.length >= CONFIG.brandMaxProposals} onClick={propose}>
              {t('brandPropose')}
            </button>
          </div>
          {!valid && name.trim() && <div class="small danger-text">{t('err_bad_name')}</div>}
        </>
      ) : (
        <button
          class="btn wide"
          onClick={() => {
            setName(state.name);
            setLogo(state.logo);
            setEditing(true);
          }}
        >
          ✏️ {t('brandNew')}
        </button>
      )}
    </div>
  );
}

// ---------- декор зала ----------


export function ShopSheet({ onClose }: { onClose: () => void }) {
  const { state, me, backend, toast, refresh } = useGame();
  const p = getPlayer(state, me.id)!;
  const [busy, setBusy] = useState<string | null>(null);
  async function buy(id: string) {
    setBusy(id);
    try {
      const st = await backend.buyGems(id);
      if (st === 'paid') {
        toast(t('shopPaid'));
        onClose();
        // Самоцветы начисляет сервер после оплаты — подтягиваем состояние
        await refresh();
        window.setTimeout(() => void refresh(), 2500);
      } else if (st === 'failed') toast(t('shopFailed'));
    } catch {
      toast(t('shopFailed'));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <div class="sheet card" onClick={(e) => e.stopPropagation()}>
        <div class="row">
          <b class="grow">
            {GEMS.icon} {L(GEMS.name)}: {p.gems}
          </b>
          <button class="btn ghost small" onClick={onClose}>
            ✕
          </button>
        </div>
        <div class="muted small">{t('shopHint', { n: CONFIG.dailyGoalActions, g: CONFIG.dailyGoalGems })}</div>
        <div class="gem-packs">
          {GEM_PACKS.map((pk) => (
            <button class="gem-pack" disabled={!!busy} onClick={() => buy(pk.id)}>
              <span class="gem-amount">
                {GEMS.icon} {pk.gems + Math.round((pk.gems * (pk.bonus ?? 0)) / 100)}
              </span>
              {pk.bonus ? <span class="tag">+{pk.bonus}%</span> : <span class="tag ghost-tag">&nbsp;</span>}
              <span class="gem-price">⭐ {pk.stars}</span>
            </button>
          ))}
        </div>
        <div class="muted tiny">{t('shopTerms')}</div>
      </div>
    </div>
  );
}

// ---------- рейтинги ----------

type Board = 'today' | 'week' | 'all' | 'team' | 'city';

export function RatingsTab() {
  const { state, me, backend, now } = useGame();
  const [board, setBoard] = useState<Board>('week');
  const [data, setData] = useState<Ratings | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    backend
      .ratings()
      .then((r) => alive && setData(r))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [state.version]);

  const tabs: [Board, string][] = [
    ['today', t('topToday')],
    ['week', t('topWeek')],
    ['all', t('topAll')],
    ['team', t('topTeam')],
    ['city', t('cityTab')],
  ];

  return (
    <div class="tab">
      <div class="segmented">
        {tabs.map(([id, label]) => (
          <button class={`seg ${board === id ? 'on' : ''}`} onClick={() => setBoard(id)}>
            {label}
          </button>
        ))}
      </div>
      <div class="muted small">{t(`topHint_${board}`)}</div>
      {board === 'team' ? (
        <TeamBoard />
      ) : board === 'city' ? (
        <CityFeed onOpen={setOpen} />
      ) : !data ? (
        <div class="card muted center">{error ? t('err_network') : '…'}</div>
      ) : (
        <BoardList rows={data[board]} meCode={state.code} onOpen={setOpen} />
      )}
      {open && <CafeCardSheet code={open} onClose={() => setOpen(null)} />}
    </div>
  );

  function TeamBoard() {
    const rows = humans(state)
      .map((h) => ({ h, pts: h.points?.week === weekId(now) ? h.points.thisWeek : 0, all: h.points?.all ?? 0 }))
      .sort((a, b) => b.pts - a.pts || b.all - a.all);
    return (
      <div class="card">
        <ol class="top">
          {rows.map((r, i) => (
            <li class={r.h.id === me.id ? 'you' : ''}>
              <span class="place">{i + 1}</span>
              <span class="grow">
                {r.h.name} <span class="muted tiny">{r.h.role === 'manager' ? '📋' : '☕'}</span>
              </span>
              <span class="muted tiny">{t('topAllShort', { n: r.all })}</span>
              <b>{r.pts}</b>
            </li>
          ))}
        </ol>
      </div>
    );
  }
}

function BoardList({ rows, meCode, onOpen }: { rows: RatingRow[]; meCode: string; onOpen: (code: string) => void }) {
  const youAt = rows.findIndex((r) => r.code === meCode || r.you);
  const shown = rows.filter((_, i) => i < 10 || Math.abs(i - youAt) <= 1);
  return (
    <div class="card">
      <ol class="top">
        {shown.map((r) => {
          const i = rows.indexOf(r);
          const gap = i > 0 && !shown.includes(rows[i - 1]);
          const you = r.code === meCode || r.you;
          return (
            <>
              {gap && <li class="top-gap">⋯</li>}
              <li class={`${you ? 'you' : ''} clickable`} onClick={() => onOpen(r.code)}>
                <span class="place">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
                {r.logo ? <LogoView logo={r.logo} size={26} /> : <span class="logo-ph" />}
                <span class="grow">
                  {r.name} {you && <span class="tag">{t('you')}</span>}
                </span>
                <b>
                  {fmtNum(r.points)} <span class="muted tiny">{t('ptsWord')}</span>
                </b>
              </li>
            </>
          );
        })}
        {!rows.length && <li class="muted">—</li>}
      </ol>
      {youAt > 0 && <div class="muted small center">{t('toNextPlace', { n: rows[youAt - 1].points - rows[youAt].points + 1 })}</div>}
    </div>
  );
}

/** Лента «Город»: открытия, новые уровни, Кубок дня. */
function CityFeed({ onOpen }: { onOpen: (code: string) => void }) {
  const { backend, now } = useGame();
  const [events, setEvents] = useState<CityEvent[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    backend
      .city()
      .then(setEvents)
      .catch(() => setError(true));
  }, []);
  if (!events) return <div class="card muted center">{error ? t('err_network') : '…'}</div>;
  if (!events.length) return <div class="card muted center">{t('cityEmpty')}</div>;
  const icon = { opened: '🎉', level_up: '⭐', cup_day: '🏆', week_top: '👑' } as const;
  return (
    <div class="card city-feed">
      {events.map((e) => (
        <div class={`city-row ${e.code ? 'clickable' : ''}`} onClick={e.code ? () => onOpen(e.code!) : undefined}>
          <span class="city-ico">{icon[e.kind]}</span>
          <span class="grow small">{t(`city_${e.kind}`, { cafe: e.cafe, level: e.level ?? 0, who: e.who ?? '', score: fmtNum(e.score ?? 0) })}</span>
          <span class="muted tiny">{timeAgo(now, e.at)}</span>
        </div>
      ))}
    </div>
  );
}

/** Карточка кофейни из рейтинга: вывеска, уровень, зал, команда, питомец; лайк и чаевые. */
export function CafeCardSheet({ code, onClose }: { code: string; onClose: () => void }) {
  const { backend, state, hero, heroSend } = useGame();
  const [card, setCard] = useState<CafeCard | null | undefined>(undefined);
  const [bump, setBump] = useState({ likes: 0, tips: 0 });
  useEffect(() => {
    backend
      .cafeCard(code)
      .then(setCard)
      .catch(() => setCard(null));
  }, [code]);
  const today = new Date().toISOString().slice(0, 10);
  const social = hero?.social?.day === today ? hero.social : { liked: [] as string[], tipped: [] as string[] };
  const liked = social.liked.includes(code);
  const tipped = social.tipped.includes(code);
  const yours = state?.code === code;
  return (
    <div class="sheet-bg" onClick={onClose}>
      <div class="sheet cafe-card" onClick={(e) => e.stopPropagation()}>
        <div class="sheet-grip" />
        {card === undefined ? (
          <div class="muted center">…</div>
        ) : card === null ? (
          <div class="muted center">{t('err_network')}</div>
        ) : (
          <>
            <div class="cafe-card-head">
              <LogoView logo={card.logo} size={64} />
              <div class="grow">
                <b class="cafe-card-name">{card.name}</b>
                <div class="row gap small">
                  <StarRow n={card.level} size={14} /> <span class="muted">{t('cardLevel', { n: card.level })}</span>
                </div>
                <div class="muted small">
                  {card.rating > 0 ? `${t('cardRating', { r: card.rating.toFixed(1) })} · ` : ''}
                  {t('cardPoints', { n: fmtNum(card.points) })}
                </div>
              </div>
            </div>
            <div class="cafe-card-hall">
              <HallScene placed={card.hall as never} wall={card.wall} floor={card.floor} name={card.name} />
            </div>
            <div class="cafe-card-team">
              <span class="muted small">{t('cardTeam')}</span>
              <div class="row gap wrap">
                {card.team.map((m) => (
                  <span class="team-chip">
                    <Avatar n={m.avatar} name={m.name} size={30} />
                    <span class="small">{m.name}</span>
                  </span>
                ))}
              </div>
            </div>
            {card.pet && (
              <div class="row gap small cafe-card-pet">
                <span class="pet-mini">
                  <PetPortrait kind={card.pet.kind} mood={card.pet.mood} skin={card.pet.skin} />
                </span>
                <span>{card.pet.name}</span>
              </div>
            )}
            {yours ? (
              <div class="muted small center">{t('cardYours')}</div>
            ) : (
              <div class="row gap cafe-card-actions">
                <button
                  class={`btn ${liked ? 'ghost' : 'primary'} grow`}
                  disabled={liked}
                  aria-label={t('cardLike')}
                  onClick={async () => {
                    if (await heroSend({ type: 'heroLike', code })) setBump((b) => ({ ...b, likes: b.likes + 1 }));
                  }}
                >
                  ❤️ {fmtNum(card.likes + bump.likes)} {liked ? '✓' : ''}
                </button>
                <button
                  class="btn grow"
                  aria-label={t('cardTip', { n: TIP_AMOUNT })}
                  disabled={tipped || (hero?.wallet ?? 0) < TIP_AMOUNT}
                  onClick={async () => {
                    if (await heroSend({ type: 'heroTip', code })) setBump((b) => ({ ...b, tips: b.tips + TIP_AMOUNT }));
                  }}
                >
                  🪙 {tipped ? '✓' : `+${TIP_AMOUNT}`}
                </button>
              </div>
            )}
            {!yours && <div class="muted tiny center">{t('cardSocialHint', { n: TIP_AMOUNT })}</div>}
          </>
        )}
        <button class="btn wide" onClick={onClose}>
          {t('close')}
        </button>
      </div>
    </div>
  );
}
