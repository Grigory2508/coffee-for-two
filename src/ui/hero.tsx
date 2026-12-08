// Герой: вкладка с профилем, инвентарём, домом, питомцем, сундучком и Кубком.
// Работает и без кофейни — поэтому компоненты получают героя через пропсы, а не из состояния кофейни.
import { useEffect, useState } from 'preact/hooks';
import { AVATARS, type CupInfo, HERO_NAME_MAX, PET_SKINS, cleanHeroName, heroBonus, heroJoy, heroLevel, petNow, type HeroCard, type HeroCommand, type HeroResult, type HeroState } from '../core/hero';
import type { CafeState } from '../core/types';
import { fmtNum, L, t } from '../i18n';
import { CONSUMABLES, BONUS_CAP, GEAR_ORDER, GEAR_SLOTS, GEAR_STAT, HERO_INV_CAP, ITEM_KINDS, allItems, itemDef, sellPrice, type GearRole, type GearStat, type HeroBonus, type ItemKind } from '../core/items';
import { HOME_SLOTS, heroCanBuy } from '../core/heroRules';
import { cafeInventory, createCafe, level } from '../core/engine';
import { CUP_DRINKS, CUP_GROUP, CUP_GUESTS, LEAGUES, cupPlan, weekAvg } from '../core/cup';
import type { ShiftEvent } from '../core/shiftlog';
import type { GuestResult, ShiftPlan } from '../core/types';
import { Shift } from './Shift';
import { SLOT_LABEL as SLOT_NAMES, type DecorSlot } from '../core/content';
import { GameCtx, useGame } from './game';
import { useContext } from 'preact/hooks';
import type { Backend } from '../net/backend';
import { WalletIcon, art } from './icons';
import { ART_RATIO } from './artSizes';
import { sprite } from './hall';
import { CHEST_DAYS, streakStatus } from '../core/chests';
import { adsAvailable, showRewardedAd } from '../net/ads';
import { PetPortrait, RoomScene } from './art';
import { CONFIG } from '../core/content';

/** Вид кофейни для отрисовки: кошелёк игрока = герой + накопленное в кофейне, опыт — из героя. */
export function withHeroView(s: CafeState, hero: HeroState | null, meId: string): CafeState {
  if (!hero) return s;
  const i = s.players.findIndex((p) => p.id === meId);
  if (i < 0) return s;
  const p = s.players[i];
  const players = s.players.slice();
  players[i] = { ...p, name: hero.name || p.name, avatar: hero.avatar, gems: (p.gems ?? 0) + (hero.gemsPending ?? 0), wallet: (p.wallet ?? 0) + hero.wallet, baristaXp: Math.max(p.baristaXp ?? 0, hero.xp.barista), managerXp: Math.max(p.managerXp ?? 0, hero.xp.manager) };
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
export function HeroProfile({ hero, wallet, heroSend }: { hero: HeroState; wallet: number; heroSend?: HeroProps['heroSend'] }) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState(hero.name);
  const clean = cleanHeroName(name);
  async function save() {
    if (!heroSend || !clean || clean === hero.name) return setEditing(false);
    if (await heroSend({ type: 'heroRename', name: clean })) setEditing(false);
  }
  return (
    <div class="card hero-card">
      <div class="hero-head">
        <Avatar n={hero.avatar} name={hero.name} onClick={heroSend ? () => setPicking(true) : undefined} />
        {picking && heroSend && <AvatarPicker hero={hero} heroSend={heroSend} onClose={() => setPicking(false)} />}
        <div class="grow">
          <button class="hero-name-btn" disabled={!heroSend || editing} onClick={() => (setName(hero.name), setEditing(true))} aria-label={t('heroRename')}>
            <b class="hero-name">{hero.name}</b> {heroSend && !editing && <span class="muted small">✏️</span>}
          </button>
          <div class="small muted">{t('heroLevel', { n: heroLevel(hero) })}</div>
        </div>
        <div class="hero-wallet">
          <WalletIcon size={18} /> <b>{fmtNum(wallet)}</b>
        </div>
      </div>
      {editing && (
        <form
          class="row gap hero-rename"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            class="input grow"
            value={name}
            maxLength={HERO_NAME_MAX}
            placeholder={t('heroNamePlaceholder')}
            autoFocus
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
          />
          <button class="btn small ghost" type="button" onClick={() => setEditing(false)}>
            ✕
          </button>
          <button class="btn small primary" type="submit" disabled={!clean}>
            {t('save')}
          </button>
        </form>
      )}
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
      <HeroProfile hero={hero} wallet={wallet} heroSend={props.heroSend} />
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
              <Avatar n={card.avatar} name={card.name} />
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
              <ItemIcon id={c.id} />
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
            <div class="muted tiny">
              {CONSUMABLES[d.id] ? L(CONSUMABLES[d.id].desc) : t(`invKind_${d.kind}`)}
              {used.has(it.uid) ? ` · ${t('invInUse')}` : ''}
            </div>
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
          {d.kind === 'gear' &&
            (used.has(it.uid) ? (
              <button class="btn small ghost" onClick={() => heroSend({ type: 'heroUnequip', slot: d.slot })}>
                {t('invTakeOff')}
              </button>
            ) : (
              <button class="btn small" onClick={() => heroSend({ type: 'heroEquip', uid: it.uid })}>
                🧥 {t('gearWear')}
              </button>
            ))}
          {d.kind === 'consumable' &&
            (it.id === 'con:energy' ? (
              <button
                class="btn small"
                disabled={!state || !game}
                onClick={async () => {
                  if (await game!.send({ type: 'useItem', uid: it.uid })) setSel(null);
                }}
              >
                🧃 {state ? t('useDrink') : t('useInCafe')}
              </button>
            ) : (
              <button
                class="btn small"
                disabled={!!hero.buff}
                onClick={async () => {
                  if (await heroSend({ type: 'heroUse', uid: it.uid })) setSel(null);
                }}
              >
                ✨ {hero.buff ? t('buffBusy') : t('useBuff')}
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
          {!used.has(it.uid) && sellPrice(it.id) > 0 && d.kind !== 'consumable' && (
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
function HeroHome({ hero, heroSend, wallet, now }: HeroProps) {
  const [slot, setSlot] = useState<string | null>(null);
  const placed: Record<string, string> = {};
  for (const [sl, uid] of Object.entries(hero.home)) {
    const it = hero.inv.find((x) => x.uid === uid);
    if (it) placed[sl] = it.id;
  }
  const pet = hero.pet ? petNow(hero.pet, now) : null;
  return (
    <div class="card hero-home-card">
      <div class="card-title">
        🏠 {t('heroHome')} {hero.room && !hero.room.open ? <span class="muted small">· {t('heroHomeClosed')}</span> : null}
      </div>
      <RoomScene
        kind="bedroom"
        placed={placed as Partial<Record<DecorSlot, string>>}
        wallpaper={hero.room?.wallpaper}
        catMood={pet ? pet.mood : null}
        catKind={pet?.kind}
        catSkin={pet?.skin}
        onSlot={(sl) => setSlot(sl)}
      />
      <div class="home-slots">
        {HOME_SLOTS.map((sl) => {
          const uid = hero.home[sl];
          const it = uid ? hero.inv.find((x) => x.uid === uid) : undefined;
          const d = it && itemDef(it.id);
          return (
            <button class={`home-slot ${slot === sl ? 'sel' : ''} ${d ? 'filled' : ''}`} onClick={() => setSlot(slot === sl ? null : sl)}>
              {it ? <ItemIcon id={it.id} /> : <span class="inv-ico">＋</span>}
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
                    <ItemIcon id={d.id} />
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
      🏠 {t('heroHome')}: <span class="row-icons">{ids.map((id) => <ItemIcon id={id} />)}</span>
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
        <div class={`row gap wrap ${kind}`} style={{ margin: '8px 0' }}>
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
        <div class="pet-preview">
          <PetPortrait kind={kind} mood={90} skin={skin} />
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

/** Снаряжение героя: слоты по ролям, магазин по слоту, бонусы с потолками. */
function HeroGear({ hero, heroSend, wallet, state }: HeroProps) {
  const game = useOptionalGame();
  const myRole = (state && game && state.players.find((p) => p.id === game.me.id)?.role) || 'barista';
  const [role, setRole] = useState<GearRole>(myRole === 'manager' ? 'manager' : 'barista');
  const [slot, setSlot] = useState<string | null>(null);
  const lvl = heroLevel(hero);
  const b = heroBonus(hero, role);
  const stats: [keyof HeroBonus, string][] = [
    ['tipPct', t('bonusTips', { n: Math.round(b.tipPct * 100) })],
    ['patienceMs', t('bonusPatience', { n: (b.patienceMs / 1000).toFixed(1) })],
    ['energyCut', t('bonusEnergy', { n: b.energyCut })],
    ['xpPct', t('bonusXp', { n: Math.round(b.xpPct * 100) })],
    ['discountPct', t('bonusDiscount', { n: Math.round(b.discountPct * 100) })],
  ];
  return (
    <div class="card">
      <div class="card-title">🧥 {t('heroGear')}</div>
      <div class="row gap" style={{ marginBottom: '8px' }}>
        <button class={`chip ${role === 'barista' ? 'on' : ''}`} onClick={() => (setRole('barista'), setSlot(null))}>
          ☕ {t('roleBarista')}
        </button>
        <button class={`chip ${role === 'manager' ? 'on' : ''}`} onClick={() => (setRole('manager'), setSlot(null))}>
          📋 {t('roleManager')}
        </button>
      </div>
      <div class="home-slots">
        {GEAR_ORDER.filter((sl) => GEAR_SLOTS[sl].role === role).map((sl) => {
          const uid = hero.equip[sl];
          const it = uid ? hero.inv.find((x) => x.uid === uid) : undefined;
          const d = it && itemDef(it.id);
          return (
            <button class={`home-slot ${slot === sl ? 'sel' : ''} ${d ? `filled tier${d.tier}` : ''}`} onClick={() => setSlot(slot === sl ? null : sl)}>
              {it ? <ItemIcon id={it.id} /> : <span class="slot-ghost"><ItemIcon id={`gear:${sl}:0`} /></span>}
              <span class="tiny">{L(GEAR_SLOTS[sl].name)}</span>
            </button>
          );
        })}
      </div>
      {slot && (
        <div class="home-shop">
          {[0, 1, 2].map((tier) => {
            const id = `gear:${slot}:${tier}`;
            const d = itemDef(id)!;
            const own = hero.inv.find((x) => x.id === id);
            const on = own && hero.equip[slot] === own.uid;
            const locked = (d.req?.hero ?? 0) > lvl;
            const st = GEAR_SLOTS[slot].stat;
            const val = GEAR_STAT[st][tier];
            return (
              <div class="row small shop-row">
                <span class={`inv-cell mini tier${tier}`}>
                  <ItemIcon id={d.id} />
                </span>
                <span class="grow">
                  {L(d.name)}
                  <div class="muted tiny">{statText(st, val)}</div>
                </span>
                {on ? (
                  <button class="btn small ghost" onClick={() => heroSend({ type: 'heroUnequip', slot })}>
                    {t('invTakeOff')}
                  </button>
                ) : own ? (
                  <button class="btn small" onClick={() => heroSend({ type: 'heroEquip', uid: own.uid })}>
                    {t('gearWear')}
                  </button>
                ) : locked ? (
                  <span class="muted tiny">🔒 {t('heroLevelReq', { n: d.req!.hero! })}</span>
                ) : (
                  <button class="btn small" disabled={wallet < d.price} onClick={() => heroSend({ type: 'heroBuy', id })}>
                    <WalletIcon size={14} /> {fmtNum(d.price)}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div class="gear-bonus small">
        {stats
          .filter(([k]) => b[k] > 0)
          .map(([k, s]) => (
            <span class={`tag ${b[k] >= BONUS_CAP[k] ? 'capped' : ''}`}>{s}</span>
          ))}
        {stats.every(([k]) => b[k] === 0) && <span class="muted">{t('gearNoBonus')}</span>}
      </div>
      <div class="muted tiny">{t('gearHint')}</div>
    </div>
  );
}

function statText(st: GearStat, v: number): string {
  if (st === 'tipPct') return t('bonusTips', { n: Math.round(v * 100) });
  if (st === 'patienceMs') return t('bonusPatience', { n: (v / 1000).toFixed(1) });
  if (st === 'energyCut') return t('bonusEnergy', { n: v });
  if (st === 'xpPct') return t('bonusXp', { n: Math.round(v * 100) });
  return t('bonusDiscount', { n: Math.round(v * 100) });
}

HERO_SECTIONS.splice(1, 0, HeroGear);

HERO_CARD_SECTIONS.unshift(({ card }) => {
  const ids = Object.values(card.equip);
  if (!ids.length) return null;
  return (
    <div class="small">
      🧥 {t('heroGear')}: <span class="row-icons">{ids.map((id) => <ItemIcon id={id} />)}</span>
    </div>
  );
});

// ---------- сундучки и расходники ----------

/** Сундучок по дню серии: 1–3 простой, 4–6 хороший, 7 королевский. */
const chestSprite = (day: number) => (day >= 7 ? 'chest-3' : day >= 4 ? 'chest-2' : 'chest-1');

/** Ежедневный сундучок: серия из 7 дней, возврат серии за рекламу. */
export function HeroChest({ hero, heroSend, now }: HeroProps) {
  const st = streakStatus(hero, now);
  const [reward, setReward] = useState<HeroResult['reward'] | null>(null);
  const [busy, setBusy] = useState(false);
  async function restore() {
    setBusy(true);
    try {
      const proof = await showRewardedAd();
      await heroSend({ type: 'restoreStreak', adProof: proof });
    } catch {
      /* реклама не загрузилась или закрыта — кнопка остаётся для повтора */
    }
    setBusy(false);
  }
  return (
    <div class="card chest-card">
      <div class="card-title">🎁 {t('chestTitle')}</div>
      <div class="chest-days">
        {Array.from({ length: CHEST_DAYS }, (_, i) => {
          const d = i + 1;
          const cur = st.opened ? hero.streak.day : st.next;
          return (
            <div class={`chest-day ${d < cur || (st.opened && d === cur) ? 'done' : ''} ${!st.opened && d === cur ? 'today' : ''}`}>
              <img class="chest-mini" src={art(chestSprite(d))} alt="" draggable={false} />
              <span class="tiny">{d}</span>
            </div>
          );
        })}
      </div>
      {!reward && !st.opened && <img class="chest-big" src={art(chestSprite(st.next))} alt="" draggable={false} />}
      {reward ? (
        <div class="chest-reward">
          <img class="chest-big open" src={art(chestSprite(reward.day ?? 1))} alt="" draggable={false} />
          <b>{t('chestGot', { day: reward.day ?? 1 })}</b>
          <div class="row gap wrap center">
            <span class="tag">
              <WalletIcon size={14} /> +{reward.money}
            </span>
            {(reward.items ?? []).map((id) => (
              <span class="tag">
                <span class="tag-ico"><ItemIcon id={id} /></span> {L(itemDef(id)?.name ?? { ru: id, en: id })}
              </span>
            ))}
            {reward.gems ? (
              <span class="tag">
                <img class="tag-ico" src={art('ic-gem')} alt="" /> +{reward.gems}
              </span>
            ) : null}
          </div>
        </div>
      ) : st.opened ? (
        <div class="muted small">{t('chestTomorrow')}</div>
      ) : (
        <button
          class="btn primary wide"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await heroSend({ type: 'openChest' });
            if (r?.reward) setReward(r.reward);
            setBusy(false);
          }}
        >
          {t('chestOpen', { day: st.next })}
        </button>
      )}
      {st.restorable > 0 && adsAvailable() && (
        <div class="chest-restore">
          <div class="small">{t('chestLost', { n: st.restorable })}</div>
          <button class="btn small" disabled={busy} onClick={restore}>
            📺 {t('chestRestore')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Активный бафф на ближайшую смену. */
function BuffNote({ hero }: HeroProps) {
  if (!hero.buff) return null;
  const c = CONSUMABLES[hero.buff.id];
  if (!c) return null;
  return (
    <div class="card buff-note small">
      {c.icon} <b>{L(c.name)}</b> — {L(c.desc)}. {t('buffNext')}
    </div>
  );
}

HERO_SECTIONS.unshift(HeroChest, BuffNote);

// ---------- Кубок барист ----------

/** Кофейня-декорация для конкурсной смены: свои продукты, одинаковая машина, без снаряжения. */
function cupCafe(base: CafeState | null, meId: string, name: string, at: number): CafeState {
  const s = createCafe({ code: 'CUP', owner: { id: meId, name }, npcName: '', cafeName: 'Cup', now: at });
  for (const k of Object.keys(s.stock)) (s.stock as Record<string, number>)[k] = 99;
  s.menu = [...CUP_DRINKS];
  s.featured = [...CUP_DRINKS];
  s.levels = { ...s.levels, machine: 2 };
  s.level = 2;
  if (base) s.cups = base.cups;
  return s;
}

function fmtLeft(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m} мин`;
}

export function HeroCup(props: HeroProps) {
  const { hero, heroSend, now, state, backend } = props;
  const game = useOptionalGame();
  const [run, setRun] = useState<{ plan: ShiftPlan; info: CupInfo } | null>(null);
  const [res, setRes] = useState<HeroResult | null>(null);
  const lg = LEAGUES[hero.cup.league] ?? LEAGUES[0];
  const active = hero.cup.active;
  const wait = hero.cup.nextAt - now;
  async function start() {
    const r = await heroSend({ type: 'cupStart' });
    if (r?.cup) setRun({ plan: cupPlan(r.cup.seed, r.cup.startedAt), info: r.cup });
  }
  async function done(_results: GuestResult[], _c: number, log?: ShiftEvent[]) {
    setRun(null);
    const r = await heroSend({ type: 'cupFinish', log: log ?? [] });
    if (r) setRes(r);
  }
  const fakeGame = run
    ? {
        state: cupCafe(state, hero.id, hero.name, run.info.startedAt),
        me: game?.me ?? { id: hero.id, name: hero.name },
        now,
        backend,
        send: async () => null,
        toast: game?.toast ?? (() => {}),
        hero,
        heroSend,
        refresh: async () => {},
        onLeft: () => {},
      }
    : null;
  return (
    <div class="card cup-card">
      <div class="card-title">
        🏆 {t('cupTitle')} <span class="tag">{lg.icon} {L(lg)}</span>
      </div>
      <div class="muted small">{t('bcupHint')}</div>
      {hero.cup.best.length > 0 && <div class="small">{t('cupWeek', { avg: fmtNum(weekAvg(hero.cup.best)), n: Math.min(5, hero.cup.best.length) })}</div>}
      {res?.cup && (
        <div class="cup-result">
          <b>{t('cupPlace', { place: res.reward?.place ?? 0, of: CUP_GROUP })}</b>
          <div class="small">
            {t('cupScore', { score: fmtNum(res.cup.score ?? 0), served: res.cup.served ?? 0, n: CUP_GUESTS })} · <WalletIcon size={14} /> +{res.reward?.money}
          </div>
          {res.cup.ok === false && <div class="small muted">{t('cupNotCounted')}</div>}
          <div class="cup-table">
            {(res.cup.table ?? []).slice(0, 5).map((e, k) => (
              <div class={`row small ${e.id === hero.id ? 'me' : ''}`}>
                <span class="cup-pos">{k + 1}</span>
                <Avatar n={e.avatar} name={e.name} size={26} />
                <span class="grow">
                  {e.id === hero.id ? t('you') : e.name}
                  {e.cafe && <span class="muted tiny"> · {e.cafe}</span>}
                </span>
                <b>{fmtNum(e.score)}</b>
              </div>
            ))}
          </div>
        </div>
      )}
      {active ? (
        <button class="btn primary wide" onClick={start}>
          ▶ {t('cupResume')}
        </button>
      ) : wait > 0 ? (
        <div class="small muted">⏳ {t('cupNext', { t: fmtLeft(wait) })}</div>
      ) : (
        <button class="btn primary wide" onClick={start}>
          🏆 {t('cupStart', { n: CUP_GUESTS })}
        </button>
      )}
      {run && fakeGame && (
        <div class="cup-overlay">
          <GameCtx.Provider value={fakeGame as never}>
            <Shift plan={run.plan} onDone={done} />
          </GameCtx.Provider>
        </div>
      )}
    </div>
  );
}

HERO_SECTIONS.splice(1, 0, HeroCup);

/** Картинка предмета: арт, если он нарисован (или есть похожий), иначе эмодзи. */
export function ItemIcon({ id }: { id: string }) {
  const d = itemDef(id);
  const name = d?.art ? sprite(d.art) : '';
  if (name && ART_RATIO[name]) return <img class="inv-img" src={art(name)} alt="" draggable={false} />;
  return <span class="inv-ico">{d?.icon ?? '📦'}</span>;
}

/** Аватар героя: картинка 1..12 или первая буква имени. */
export function Avatar({ n, name, size = 52, onClick }: { n?: number; name: string; size?: number; onClick?: () => void }) {
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.46)}px` };
  const inner = n && n > 0 ? <img src={art(`ava-${n}`)} alt="" draggable={false} /> : name.slice(0, 1).toUpperCase();
  return onClick ? (
    <button class="hero-ava" style={style} onClick={onClick} aria-label={t('avatarPick')}>
      {inner}
      <span class="ava-edit">✏️</span>
    </button>
  ) : (
    <div class="hero-ava" style={style}>
      {inner}
    </div>
  );
}

/** Выбор аватара героя. */
function AvatarPicker({ hero, heroSend, onClose }: { hero: HeroState; heroSend: HeroProps['heroSend']; onClose: () => void }) {
  return (
    <div class="sheet-bg" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <div class="sheet-grip" />
        <div class="card-title">{t('avatarPick')}</div>
        <div class="ava-grid">
          {Array.from({ length: AVATARS + 1 }, (_, n) => (
            <button
              class={`ava-opt ${(hero.avatar ?? 0) === n ? 'on' : ''}`}
              onClick={async () => {
                if (await heroSend({ type: 'heroAvatar', n })) onClose();
              }}
            >
              <Avatar n={n} name={hero.name} size={60} />
            </button>
          ))}
        </div>
        <button class="btn wide" onClick={onClose}>
          {t('close')}
        </button>
      </div>
    </div>
  );
}
