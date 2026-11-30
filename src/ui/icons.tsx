import { ART_RATIO } from './artSizes';
import { type CafeDecorSlot, type CafeSlot, type DairyType, type DessertId, type MilkKind, type StockId } from '../core/content';

// Арт из Gemini (Nano Banana): иконки и сцены лежат в public/art как WebP.
// Ключи — контрактные имена файлов; эмодзи остаются в content.ts как запасной текст (aria, логи бота).

const BASE = import.meta.env.BASE_URL;

export const art = (name: string) => `${BASE}art/${name}.webp`;

/** Иконка продукта на складе: имя файла выводится из id. */
export function stockArt(k: StockId): string {
  if (k === 'beans') return 'stock-beans';
  if (k === 'cups') return 'stock-cups';
  if (k === 'catFood') return 'stock-catfood';
  const [kind, id] = k.split('_');
  return `${kind === 'ds' ? 'ds' : kind === 'syr' ? 'syr' : kind}-${id}`;
}

export function Img({ name, size = 24, alt = '', class: cls = '' }: { name: string; size?: number; alt?: string; class?: string }) {
  return <img class={`art-icon ${cls}`} src={art(name)} width={size} height={size} alt={alt} draggable={false} />;
}

export const StockIcon = ({ k, size = 24 }: { k: StockId; size?: number }) => <Img name={stockArt(k)} size={size} />;
export const DessertIcon = ({ d, size = 24 }: { d: DessertId; size?: number }) => <Img name={`ds-${d}`} size={size} />;
/** Значок вида молока поверх пакета: крупный, чтобы виды различались и на маленьком размере. */
export const MILK_BADGE: Record<MilkKind, { sym: string; bg: string }> = {
  regular: { sym: '🐄', bg: '#e6f0fb' },
  oat: { sym: '🌾', bg: '#f6e3bf' },
  lactoFree: { sym: '🍃', bg: '#dff1dc' },
  coconut: { sym: '🥥', bg: '#efe4da' },
};
export const MilkIcon = ({ kind, type = 'milk', size = 24, badge = true }: { kind: MilkKind; type?: DairyType; size?: number; badge?: boolean }) => (
  <span class="milk-icon" style={{ width: `${size}px`, height: `${size}px` }}>
    <Img name={`${type}-${kind}`} size={size} />
    {badge && (
      <i class="milk-badge" style={{ background: MILK_BADGE[kind].bg, fontSize: `${Math.max(9, Math.round(size * 0.42))}px` }}>
        {MILK_BADGE[kind].sym}
      </i>
    )}
  </span>
);
export const Coin = ({ size = 16 }: { size?: number }) => <Img name="ui-coin" size={size} class="inline" />;
export const Bolt = ({ size = 16 }: { size?: number }) => <Img name="ui-energy" size={size} class="inline" />;
export const StarIcon = ({ size = 16 }: { size?: number }) => <Img name="ui-star" size={size} class="inline" />;

/** Голова гостя (кружок из спрайта guest-*): постоянные — guest-<id>. */
/** Кадр головы для каждого гостя: [размер фона %, x %, y %] — квадрат по голове целиком (от макушки до шеи), посчитан по альфе спрайтов. */
const HEAD_CROP: Record<string, [number, number, number]> = {
  'guest-g1': [110, 54, 0], 'guest-g2': [129, 52, 0], 'guest-g3': [119, 61, 0], 'guest-g4': [164, 47, 0], 'guest-g5': [111, 67, 0], 'guest-g6': [122, 50, 0],
  'guest-g7': [100, 50, 0], 'guest-g8': [119, 43, 0], 'guest-g9': [145, 49, 0], 'guest-mark': [122, 49, 0], 'guest-tolik': [121, 76, 0], 'guest-vera': [98, 50, 0],
};
export function GuestHead({ name, size = 32 }: { name: string; size?: number }) {
  const c = HEAD_CROP[name];
  return <span class="guest-head" style={{ width: `${size}px`, height: `${size}px`, backgroundImage: `url(${art(name)})`, ...(c ? { backgroundSize: `${c[0]}% auto`, backgroundPosition: `${c[1]}% ${c[2]}%` } : {}) }} />;
}

/** Стойка (стиль cozy): фон scene-counter, кофемашина по уровню на прилавке. decor/onSlot/active — для совместимости, не используются. */
export function CafeArt({ levels }: { levels?: Partial<Record<CafeSlot, number>>; decor?: Partial<Record<CafeDecorSlot, string>>; onSlot?: (s: CafeDecorSlot) => void; active?: CafeDecorSlot }) {
  const m = Math.min(3, Math.max(1, levels?.machine ?? 1));
  return (
    <div class="scene cozy-hero">
      <div class="cozy-hero-inner">
        <img class="cozy-hero-bg" src={art('scene-counter')} alt="" draggable={false} />
        {levels && <img class="cozy-hero-machine" key={m} src={art(`machine-${m}`)} style={{ width: `${[17, 27, 30][m - 1]}%` }} alt="" draggable={false} />}
      </div>
    </div>
  );
}

/** Личный кошелёк — розовый кошелёк с застёжкой (в отличие от монеты бюджета). */
export const WalletIcon = ({ size = 16 }: { size?: number }) => (
  <svg class="inline" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 8.5 Q4 6 6.5 6 H17.5 Q20 6 20 8.5 V17.5 Q20 20 17.5 20 H6.5 Q4 20 4 17.5 Z" fill="#f4a3b4" stroke="#5b3b2b" stroke-width="1.8" />
    <path d="M8 6 Q12 2.5 16 6" fill="none" stroke="#5b3b2b" stroke-width="1.8" />
    <rect x="13" y="11" width="7" height="5" rx="2" fill="#ffd873" stroke="#5b3b2b" stroke-width="1.6" />
    <circle cx="16" cy="13.5" r="1" fill="#5b3b2b" />
  </svg>
);

/** Рисованная иконка интерфейса (ic-*.webp); пока картинки нет — эмодзи. */
export function UiIcon({ name, emoji, size = 22 }: { name: string; emoji: string; size?: number }) {
  return ART_RATIO[`ic-${name}`] ? <img class="ui-icon" src={art(`ic-${name}`)} width={size} height={size} alt="" draggable={false} /> : <span class="ui-emoji">{emoji}</span>;
}

/** Питчер с молоком и крупным значком пены: без пены — гладкая волна, тонкая — пара пузырьков, густая — облако. */
export function TexIcon({ x, size = 40 }: { x: 'none' | 'thin' | 'thick'; size?: number }) {
  const b = Math.max(16, Math.round(size * 0.62));
  return (
    <span class={`tex-icon tex-${x}`} style={{ width: `${size}px`, height: `${size}px` }}>
      <Img name={`tex-${x}`} size={size} />
      <svg class="tex-badge" width={b} height={b} viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="9" fill={x === 'none' ? '#dfeefa' : x === 'thin' ? '#fff3c8' : '#ffe1ec'} stroke="#5b3b2b" stroke-width="1.6" />
        {x === 'none' && <path d="M4.5 11 q2.75 -2.5 5.5 0 t5.5 0" fill="none" stroke="#3f8fc7" stroke-width="2" stroke-linecap="round" />}
        {x === 'thin' && (
          <g fill="#fff" stroke="#5b3b2b" stroke-width="1.1">
            <circle cx="7.5" cy="11.5" r="2.4" />
            <circle cx="12.5" cy="10.5" r="1.8" />
          </g>
        )}
        {x === 'thick' && <path d="M5 13.5 q-2 -3.5 1.5 -4.5 q1 -3.5 4 -2.5 q3 -2 4.5 1.5 q3 0.5 1.5 5.5 z" fill="#fff" stroke="#5b3b2b" stroke-width="1.2" stroke-linejoin="round" />}
      </svg>
    </span>
  );
}
