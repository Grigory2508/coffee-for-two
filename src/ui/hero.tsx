// Герой: вкладка с профилем, инвентарём, домом, питомцем, сундучком и Кубком.
// Работает и без кофейни — поэтому компоненты получают героя через пропсы, а не из состояния кофейни.
import { useEffect, useState } from 'preact/hooks';
import { level } from '../core/engine';
import { heroLevel, type HeroCard, type HeroCommand, type HeroResult, type HeroState } from '../core/hero';
import type { CafeState } from '../core/types';
import { fmtNum, t } from '../i18n';
import type { Backend } from '../net/backend';
import { WalletIcon } from './icons';

/** Вид кофейни для отрисовки: кошелёк игрока = герой + накопленное в кофейне, опыт — из героя. */
export function withHeroView(s: CafeState, hero: HeroState | null, meId: string): CafeState {
  if (!hero) return s;
  const i = s.players.findIndex((p) => p.id === meId);
  if (i < 0) return s;
  const p = s.players[i];
  const players = s.players.slice();
  players[i] = { ...p, wallet: (p.wallet ?? 0) + hero.wallet, baristaXp: Math.max(p.baristaXp ?? 0, hero.xp.barista), managerXp: Math.max(p.managerXp ?? 0, hero.xp.manager) };
  return { ...s, players };
}

export interface HeroProps {
  hero: HeroState;
  heroSend: (cmd: HeroCommand, opts?: { quiet?: boolean }) => Promise<HeroResult | null>;
  /** Кофейня, если игрок в ней состоит. */
  state: CafeState | null;
  backend: Backend;
  now: number;
  /** Кошелёк с учётом накопленного в кофейне. */
  wallet: number;
}

function XpBar({ label, xp }: { label: string; xp: number }) {
  const lv = level(xp);
  const from = 50 * lv * lv;
  const to = 50 * (lv + 1) * (lv + 1);
  const p = Math.min(1, (xp - from) / Math.max(1, to - from));
  return (
    <div class="xp-row">
      <span class="small">
        {label} · <b>{t('lvlShort', { n: lv })}</b>
      </span>
      <div class="xp-bar">
        <i style={{ width: `${p * 100}%` }} />
      </div>
      <span class="muted tiny">
        {fmtNum(xp - from)} / {fmtNum(to - from)}
      </span>
    </div>
  );
}

/** Профиль героя: уровень, мастерство, кошелёк, история кофеен. */
export function HeroProfile({ hero, wallet }: { hero: HeroState; wallet: number }) {
  return (
    <div class="card hero-card">
      <div class="hero-head">
        <div class="hero-ava">{hero.name.slice(0, 1).toUpperCase()}</div>
        <div class="grow">
          <b class="hero-name">{hero.name}</b>
          <div class="small muted">{t('heroLevel', { n: heroLevel(hero) })}</div>
        </div>
        <div class="hero-wallet">
          <WalletIcon size={18} /> <b>{fmtNum(wallet)}</b>
        </div>
      </div>
      <XpBar label={t('roleBarista')} xp={hero.xp.barista} />
      <XpBar label={t('roleManager')} xp={hero.xp.manager} />
    </div>
  );
}

function CafeHistory({ hero }: { hero: HeroState }) {
  if (!hero.cafes.length) return null;
  return (
    <div class="card">
      <div class="card-title">☕ {t('heroCafes')}</div>
      {hero.cafes
        .slice()
        .reverse()
        .map((c) => (
          <div class="row small">
            <span class="grow">{c.name}</span>
            <span class="muted">{c.to ? t('heroCafePast') : t('heroCafeNow')}</span>
          </div>
        ))}
    </div>
  );
}

/** Вкладка «Герой». Разделы инвентаря, дома, питомца, сундучка и Кубка подключаются ниже. */
export function HeroPanel(props: HeroProps) {
  const { hero, wallet } = props;
  return (
    <div class="tab hero-tab">
      <HeroProfile hero={hero} wallet={wallet} />
      {HERO_SECTIONS.map((S) => (
        <S {...props} />
      ))}
      <CafeHistory hero={hero} />
      <div class="muted small center">{t('heroKeeps')}</div>
    </div>
  );
}

/** Разделы вкладки героя (добавляются по мере готовности систем). */
export const HERO_SECTIONS: ((p: HeroProps) => preact.JSX.Element | null)[] = [];

/** Карточка чужого героя — открывается из списка команды. */
export function HeroCardSheet({ player, backend, onClose }: { player: string; backend: Backend; onClose: () => void }) {
  const [card, setCard] = useState<HeroCard | null | undefined>(undefined);
  useEffect(() => {
    backend
      .heroCard(player)
      .then(setCard)
      .catch(() => setCard(null));
  }, [player]);
  return (
    <div class="sheet-bg" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <div class="sheet-grip" />
        {card === undefined ? (
          <div class="muted center">…</div>
        ) : card === null ? (
          <div class="muted center">{t('heroCardNone')}</div>
        ) : (
          <>
            <div class="hero-head">
              <div class="hero-ava">{card.name.slice(0, 1).toUpperCase()}</div>
              <div class="grow">
                <b class="hero-name">{card.name}</b>
                <div class="small muted">{t('heroLevel', { n: card.level })}</div>
              </div>
            </div>
            <XpBar label={t('roleBarista')} xp={card.xp.barista} />
            <XpBar label={t('roleManager')} xp={card.xp.manager} />
            {HERO_CARD_SECTIONS.map((S) => (
              <S card={card} />
            ))}
            {card.cafes.length > 0 && (
              <div class="small muted">
                {t('heroCafes')}: {card.cafes.map((c) => c.name).join(', ')}
              </div>
            )}
          </>
        )}
        <button class="btn wide" onClick={onClose}>
          {t('close')}
        </button>
      </div>
    </div>
  );
}

export const HERO_CARD_SECTIONS: ((p: { card: HeroCard }) => preact.JSX.Element | null)[] = [];
