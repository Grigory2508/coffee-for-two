// Герой: вкладка с профилем, инвентарём, домом, питомцем, сундучком и Кубком.
// Работает и без кофейни — поэтому компоненты получают героя через пропсы, а не из состояния кофейни.
import { useEffect, useState } from 'preact/hooks';
import { PET_SKINS, heroJoy, heroLevel, petNow, type HeroCard, type HeroCommand, type HeroResult, type HeroState } from '../core/hero';
import type { CafeState } from '../core/types';
import { fmtNum, L, t } from '../i18n';
import { HERO_INV_CAP, ITEM_KINDS, allItems, itemDef, sellPrice, type ItemKind } from '../core/items';
import { HOME_SLOTS, heroCanBuy } from '../core/heroRules';
import { cafeInventory, level } from '../core/engine';
import { SLOT_LABEL as SLOT_NAMES, type DecorSlot } from '../core/content';
import { GameCtx, useGame } from './game';
import { useContext } from 'preact/hooks';
import type { Backend } from '../net/backend';
import { WalletIcon } from './icons';
import { PetPortrait } from './art';
import { CONFIG } from '../core/content';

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

// ---------- инвентарь ----------

const KIND_ICON: Record<ItemKind, string> = { gear: '🧥', furniture: '🛋️', decor: '🖼️', equipment: '⚙️', cups: '☕', consumable: '🧃' };

export interface InvCell {
  key: string;
  id: string;
  n?: number;
  /** Стоит в слоте / надет. */
  used?: boolean;
}

/** Сетка 1×1 с фильтрами по типу. Тап по ячейке — выбор. */
export function InventoryGrid({ cells, cap, selected, onSelect }: { cells: InvCell[]; cap?: number; selected: string | null; onSelect: (key: string | null) => void }) {
  const [kind, setKind] = useState<ItemKind | 'all'>('all');
  const kinds = ITEM_KINDS.filter((k) => cells.some((c) => itemDef(c.id)?.kind === k));
  const shown = cells.filter((c) => kind === 'all' || itemDef(c.id)?.kind === kind);
  const empty = cap ? Math.max(0, cap - cells.length) : 0;
  return (
    <div class="inv">
      {kinds.length > 1 && (
        <div class="inv-filters">
          <button class={`chip ${kind === 'all' ? 'on' : ''}`} onClick={() => setKind('all')}>
            {t('invAll')}
          </button>
          {kinds.map((k) => (
            <button class={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
              {KIND_ICON[k]} {t(`invKind_${k}`)}
            </button>
          ))}
        </div>
      )}
      <div class="inv-grid">
        {shown.map((c) => {
          const d = itemDef(c.id);
          return (
            <button class={`inv-cell tier${d?.tier ?? 0} ${selected === c.key ? 'sel' : ''} ${c.used ? 'used' : ''}`} onClick={() => onSelect(selected === c.key ? null : c.key)} title={d ? L(d.name) : c.id}>
              <span class="inv-ico">{d?.icon ?? '📦'}</span>
              {c.n && c.n > 1 ? <span class="inv-n">{c.n}</span> : null}
              {c.used ? <span class="inv-used">✓</span> : null}
            </button>
          );
        })}
        {kind === 'all' && Array.from({ length: empty }, () => <div class="inv-cell empty" />)}
      </div>
      {cap ? <div class="muted tiny right">{t('invCap', { n: cells.length, cap })}</div> : null}
    </div>
  );
}

/** Инвентарь героя: продать, поставить в дом, подарить кофейне. */
function HeroInventory({ hero, heroSend, state }: HeroProps) {
  const [sel, setSel] = useState<string | null>(null);
  const game = useOptionalGame();
  const used = new Set([...Object.values(hero.home), ...Object.values(hero.equip)]);
  const cells: InvCell[] = hero.inv.map((it) => ({ key: it.uid, id: it.id, n: it.n, used: used.has(it.uid) }));
  const it = hero.inv.find((x) => x.uid === sel);
  const d = it && itemDef(it.id);
  const canGift = !!state && !!game && d && (d.place.includes('hall') || d.place.includes('rest')) && !used.has(it!.uid);
  return (
    <div class="card">
      <div class="card-title">🎒 {t('heroInv')}</div>
      {!cells.length ? <div class="muted small">{t('heroInvEmpty')}</div> : <InventoryGrid cells={cells} cap={HERO_INV_CAP} selected={sel} onSelect={setSel} />}
      {it && d && (
        <div class="inv-actions">
          <div class="grow">
            <b>{L(d.name)}</b>
            <div class="muted tiny">{t(`invKind_${d.kind}`)}{used.has(it.uid) ? ` · ${t('invInUse')}` : ''}</div>
          </div>
          {d.place.includes('home') &&
            (used.has(it.uid) ? (
              <button class="btn small ghost" onClick={() => heroSend({ type: 'heroUnplace', slot: d.slot })}>
                {t('invTakeOff')}
              </button>
            ) : (
              <button class="btn small" onClick={() => heroSend({ type: 'heroPlace', uid: it.uid, slot: d.slot })}>
                🏠 {t('invPlaceHome')}
              </button>
            ))}
          {canGift && (
            <button
              class="btn small"
              onClick={async () => {
                if (!confirm(t('giftItemConfirm'))) return;
                if (await game!.send({ type: 'giftItem', uid: it.uid })) setSel(null);
              }}
            >
              🎁 {t('invGift')}
            </button>
          )}
          {!used.has(it.uid) && (
            <button
              class="btn small ghost"
              onClick={async () => {
                if (await heroSend({ type: 'heroSell', uid: it.uid })) setSel(null);
              }}
            >
              {t('invSell', { n: fmtNum(sellPrice(it.id)) })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Дом героя: слоты и покупка мебели на личные деньги. */
function HeroHome({ hero, heroSend, wallet }: HeroProps) {
  const [slot, setSlot] = useState<string | null>(null);
  return (
    <div class="card">
      <div class="card-title">
        🏠 {t('heroHome')} {hero.room && !hero.room.open ? <span class="muted small">· {t('heroHomeClosed')}</span> : null}
      </div>
      <div class="home-slots">
        {HOME_SLOTS.map((sl) => {
          const uid = hero.home[sl];
          const it = uid ? hero.inv.find((x) => x.uid === uid) : undefined;
          const d = it && itemDef(it.id);
          return (
            <button class={`home-slot ${slot === sl ? 'sel' : ''} ${d ? 'filled' : ''}`} onClick={() => setSlot(slot === sl ? null : sl)}>
              <span class="inv-ico">{d?.icon ?? '＋'}</span>
              <span class="tiny">{L(SLOT_NAMES[sl as DecorSlot])}</span>
            </button>
          );
        })}
      </div>
      {slot && (
        <div class="home-shop">
          {allItems()
            .filter((d) => d.slot === slot && d.place.includes('home') && heroCanBuy(d.id))
            .map((d) => {
              const own = hero.inv.find((x) => x.id === d.id);
              const placed = own && hero.home[slot] === own.uid;
              return (
                <div class="row small shop-row">
                  <span class={`inv-cell mini tier${d.tier}`}>
                    <span class="inv-ico">{d.icon}</span>
                  </span>
                  <span class="grow">{L(d.name)}</span>
                  {placed ? (
                    <span class="muted">✓</span>
                  ) : own ? (
                    <button class="btn small" onClick={() => heroSend({ type: 'heroPlace', uid: own.uid, slot })}>
                      {t('invPut')}
                    </button>
                  ) : (
                    <button class="btn small" disabled={wallet < d.price} onClick={() => heroSend({ type: 'heroBuy', id: d.id })}>
                      <WalletIcon size={14} /> {fmtNum(d.price)}
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      )}
      <div class="muted tiny">{t('heroHomeHint')}</div>
    </div>
  );
}

HERO_SECTIONS.push(HeroInventory, HeroHome);

/** Карточка чужого героя: что стоит у него дома. */
HERO_CARD_SECTIONS.push(({ card }) => {
  const ids = Object.values(card.home);
  if (!ids.length) return null;
  return (
    <div class="small">
      🏠 {t('heroHome')}: {ids.map((id) => itemDef(id)?.icon ?? '📦').join(' ')}
    </div>
  );
});

/** Инвентарь кофейни: вещи, которые не выставлены. Продаёт управляющий. */
export function CafeInventory() {
  const { state, me, send } = useGame();
  const [sel, setSel] = useState<string | null>(null);
  const ids = cafeInventory(state);
  const p = state.players.find((x) => x.id === me.id);
  const isManager = p?.role === 'manager';
  const cells: InvCell[] = ids.map((id) => ({ key: id, id }));
  const d = sel ? itemDef(sel) : undefined;
  return (
    <div class="card">
      <div class="card-title">📦 {t('cafeInv')}</div>
      {!cells.length ? (
        <div class="muted small">{t('cafeInvEmpty')}</div>
      ) : (
        <InventoryGrid cells={cells} selected={sel} onSelect={setSel} />
      )}
      {sel && d && (
        <div class="inv-actions">
          <div class="grow">
            <b>{L(d.name)}</b>
            <div class="muted tiny">{t(`invKind_${d.kind}`)}</div>
          </div>
          {isManager && sellPrice(sel) > 0 ? (
            <button
              class="btn small ghost"
              onClick={async () => {
                if (await send({ type: 'sellItem', id: sel })) setSel(null);
              }}
            >
              {t('invSellCafe', { n: fmtNum(sellPrice(sel)) })}
            </button>
          ) : (
            <span class="muted tiny">{t('invManagerOnly')}</span>
          )}
        </div>
      )}
    </div>
  );
}

function useOptionalGame() {
  return useContext(GameCtx);
}

/** Свой питомец героя. */
function HeroPetCard({ hero, heroSend, now, wallet }: HeroProps) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'cat' | 'dog'>('cat');
  const [skin, setSkin] = useState(0);
  if (!hero.pet)
    return (
      <div class="card">
        <div class="card-title">🐾 {t('heroPet')}</div>
        <div class="muted small">{t('heroPetNone')}</div>
        <div class="row gap" style={{ margin: '8px 0' }}>
          <button class={`chip ${kind === 'cat' ? 'on' : ''}`} onClick={() => setKind('cat')}>
            🐈 {t('petCat')}
          </button>
          <button class={`chip ${kind === 'dog' ? 'on' : ''}`} onClick={() => setKind('dog')}>
            🐕 {t('petDog')}
          </button>
          <span class="muted small">{t('petSkin')}:</span>
          {Array.from({ length: PET_SKINS }, (_, i) => (
            <button class={`skin-dot skin${i} ${skin === i ? 'on' : ''}`} onClick={() => setSkin(i)} aria-label={`${t('petSkin')} ${i + 1}`} />
          ))}
        </div>
        <div class="row">
          <input class="input grow" value={name} maxLength={20} placeholder={t('catNamePlaceholder')} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="btn primary" disabled={!name.trim() || wallet < CONFIG.heroPetCost} onClick={() => heroSend({ type: 'adoptPet', kind, skin, name })}>
            {t('heroPetAdopt', { n: CONFIG.heroPetCost })}
          </button>
        </div>
      </div>
    );
  const p = petNow(hero.pet, now);
  const joy = heroJoy(hero, now);
  const petIn = hero.pet.pettedAt + CONFIG.catPetCooldownMs - now;
  return (
    <div class="card">
      <div class="card-title">🐾 {t('heroPet')}</div>
      <div class="cat-card">
        <button class="cat-tap" disabled={petIn > 0} onClick={() => heroSend({ type: 'petPet' })} aria-label={t('pet')}>
          <PetPortrait kind={p.kind} mood={p.mood} skin={p.skin} />
        </button>
        <div class="grow">
          <b>{p.name}</b>
          <div class="small">{p.hunger > 30 ? t('heroPetBonus', { n: joy }) : t('heroPetSad')}</div>
          <div class="small muted">
            {t('hunger')}: {Math.round(p.hunger)} · {t('mood')}: {Math.round(p.mood)}
          </div>
          <div class="row gap wrap">
            <button class="btn small" disabled={wallet < CONFIG.heroPetFoodCost} onClick={() => heroSend({ type: 'feedPet' })}>
              🐟 {t('heroPetFeed', { n: CONFIG.heroPetFoodCost })}
            </button>
            <button class="btn small" disabled={petIn > 0} onClick={() => heroSend({ type: 'petPet' })}>
              ✋ {t('pet')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

HERO_SECTIONS.push(HeroPetCard);

HERO_CARD_SECTIONS.push(({ card }) =>
  card.pet ? (
    <div class="small">
      🐾 {card.pet.kind === 'dog' ? t('petDog') : t('petCat')} {card.pet.name}
    </div>
  ) : null,
);
