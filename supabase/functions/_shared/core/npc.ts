// Кофейни-соседи: 30 кофеен, которые живут по правилам игры, пока живых игроков мало.
// Их состояние не хранится — оно целиком выводится из профиля и времени (детерминированно),
// поэтому сервер и клиент видят одно и то же, а нагрузки и расписаний нет.
// Калибровка: самый активный живой игрок выходит в тройку недели за 2–3 недели.
import { CAFE_SLOT_ORDER, HALL_FLOORS, HALL_ITEMS, HALL_SLOTS, HALL_WALLS, LOGO_COLORS, LOGO_DECOS, LOGO_FONTS, LOGO_FRAMES, LOGO_ICONS, LOGO_SHAPES, type CafeSlot, type Logo } from './content.ts';
import { dayKey, weekId } from './engine.ts';
import { LEVELS } from './orders.ts';
import { hashString, mulberry32 } from './rng.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** С этого момента живёт мир кофеен-соседей. Кто-то открылся раньше, кто-то откроется позже. */
export const WORLD_EPOCH = Date.UTC(2026, 11, 1);
export const NPC_COUNT = 30;
/** Сколько кофеен хотим видеть в рейтинге: соседей столько, сколько не хватает живых. */
export const BOARD_TARGET = 30;

export type Persona = 'pro' | 'steady' | 'burst' | 'weekend' | 'casual';

export interface NpcHero {
  id: string;
  name: string;
  avatar: number;
  role: 'barista' | 'manager';
}

export interface NpcProfile {
  code: string;
  name: string;
  logo: Logo;
  persona: Persona;
  /** Мастерство 0..1: качество смен и шанс сдать экзамен. */
  skill: number;
  bornAt: number;
  /** Часовой пояс команды: +3 (Москва) или +4 (Ереван). */
  tz: number;
  heroes: NpcHero[];
  pet: { kind: 'cat' | 'dog'; skin: number; name: string } | null;
  /** Порядок ухода: чем меньше, тем дольше остаётся. */
  keep: number;
}

// Оригинальные названия — чтобы не путались с настоящими сетями
const NAMES = [
  'Ласточка на крыше', 'Пенка и Пятница', 'Кофейный трамвай', 'Медленный понедельник', 'Соседский латте',
  'Жжёный сахар', 'Марципан и мох', 'Кошка в капучино', 'Рыжий питчер', 'Полпятого',
  'Кофеварня №7', 'Облепиха & Ко', 'Кардамон', 'Утренний туман', 'Три ложки',
  'Мятный подоконник', 'Сова не спит', 'Зелёная дверь', 'Горький шоколад', 'Чашка на двоих',
  'Бариста и кит', 'Фундук', 'Тёплые ладошки', 'Кофе у моста', 'Лимонный пирог',
  'Северный ветер', 'Пряник', 'Лунный бобр', 'Чёрный кот и молоко', 'Солнечный зайчик',
];

const FEMALE = ['Аня', 'Лиза', 'Оля', 'Катя', 'Нина', 'Вера', 'Юля', 'Соня', 'Маша', 'Зоя', 'Ася', 'Даша', 'Полина', 'Алина', 'Ксюша', 'Мила', 'Ева', 'Таня', 'Лена', 'Варя', 'Кира', 'Арина', 'Света', 'Майя'];
const MALE = ['Миша', 'Тимур', 'Дима', 'Ваня', 'Гоша', 'Рома', 'Артём', 'Лёва', 'Костя', 'Эрик', 'Саша', 'Никита', 'Егор', 'Паша', 'Арсен', 'Давид', 'Гриша', 'Илья', 'Макс', 'Федя', 'Олег', 'Стас', 'Марк', 'Тигран'];
const PET_NAMES = ['Пломбир', 'Бублик', 'Корица', 'Зефир', 'Мокко', 'Ириска', 'Пончик', 'Шоколадка', 'Маффин', 'Тостик', 'Кекс', 'Карамель'];

// Характеры: 3 профи, 8 старожилов, 6 энтузиастов, 6 «выходного дня», 7 «заходят иногда»
const PERSONAS: Persona[] = ['pro', 'pro', 'pro', ...Array(8).fill('steady'), ...Array(6).fill('burst'), ...Array(6).fill('weekend'), ...Array(7).fill('casual')];

const SKILL: Record<Persona, [number, number]> = {
  pro: [0.86, 0.95],
  steady: [0.72, 0.86],
  burst: [0.62, 0.82],
  weekend: [0.65, 0.84],
  casual: [0.55, 0.75],
};

/** Смен в день по характеру (в среднем). */
function shiftsPerDay(p: NpcProfile, dayIndex: number, weekday: number, s: NpcState): number {
  const weekend = weekday === 5 || weekday === 6 || weekday === 0;
  switch (p.persona) {
    case 'pro': {
      // Профи держат недельную планку, а не растут бесконечно: добирают недостающее до цели за оставшиеся дни.
      // Тройка недели ≈ 4300 очков — между самым активным игроком на 1-м уровне (≈3500) и на 2-м (≈4650).
      const goal = PRO_WEEK[p.keep % PRO_WEEK.length] * (0.94 + 0.12 * mulberry32(hashString(`${p.code}:${s.week.id}`))());
      const daysLeft = ((7 - ((weekday + 6) % 7)) as number) || 1;
      return Math.max(0, Math.min(9, (goal - s.week.points) / (daysLeft * npcGuests(s.level) * 10.2)));
    }
    case 'steady':
      return 3;
    case 'burst':
      return dayIndex < 12 ? 6 : dayIndex < 20 ? 3 : 1.1;
    case 'weekend':
      return weekend ? 4.5 : 0.8;
    case 'casual':
      return 1.6;
  }
}

/** Активность по местному часу: утро, обед, вечер; ночью почти никого. */
/** Недельная планка трёх профи. */
const PRO_WEEK = [5300, 4800, 4300];

const HOUR_W = [0.05, 0.02, 0.01, 0.01, 0.01, 0.02, 0.1, 0.4, 0.8, 1, 0.9, 0.8, 1, 1.1, 0.9, 0.8, 0.8, 0.9, 1.2, 1.3, 1.2, 1, 0.7, 0.3];
const HOUR_SUM = HOUR_W.reduce((a, b) => a + b, 0);

const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let PROFILES: NpcProfile[] | null = null;

/** Профили соседей (постоянные). */
export function npcProfiles(): NpcProfile[] {
  if (PROFILES) return PROFILES;
  const rnd = mulberry32(0x5eed_c0f3);
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const usedNames = new Set<string>();
  const out: NpcProfile[] = [];
  for (let i = 0; i < NPC_COUNT; i++) {
    const persona = PERSONAS[i];
    const [lo, hi] = SKILL[persona];
    let code = '';
    for (let k = 0; k < 8; k++) code += CODE_ABC[Math.floor(rnd() * CODE_ABC.length)];
    // Профи и старожилы открылись до старта мира, энтузиасты появляются со временем
    const age = persona === 'pro' ? 20 + rnd() * 25 : persona === 'steady' ? 5 + rnd() * 30 : persona === 'burst' ? -5 - rnd() * 80 : -10 + rnd() * 40;
    const bornAt = Math.floor(WORLD_EPOCH - age * DAY);
    const teamMax = 2 + Math.floor(rnd() * 3);
    const heroes: NpcHero[] = [];
    for (let h = 0; h < teamMax + 2; h++) {
      let name = '';
      let female = false;
      for (let tries = 0; tries < 20; tries++) {
        female = rnd() < 0.55;
        name = pick(female ? FEMALE : MALE);
        if (!usedNames.has(name + i)) break;
      }
      usedNames.add(name + i);
      heroes.push({ id: `npc${i}h${h}`, name, avatar: (female ? 1 : 2) + 2 * Math.floor(rnd() * 6), role: h === 1 ? 'manager' : h === 0 ? 'barista' : rnd() < 0.6 ? 'barista' : 'manager' });
    }
    const logo: Logo = {
      shape: Math.floor(rnd() * LOGO_SHAPES.length),
      bg: 0,
      fg: 0,
      icon: Math.floor(rnd() * LOGO_ICONS.length),
      text: rnd() < 0.3 ? initials(NAMES[i]) : '',
      frame: Math.floor(rnd() * LOGO_FRAMES.length),
      font: Math.floor(rnd() * LOGO_FONTS.length),
      deco: rnd() < 0.45 ? Math.floor(rnd() * LOGO_DECOS.length) : 0,
    };
    // Контрастная пара цветов: тёмный фон — светлый рисунок и наоборот
    const dark = [0, 4, 5, 7, 8, 11, 12, 14, 3, 1];
    const light = [6, 13, 10, 2, 9];
    if (rnd() < 0.7) {
      logo.bg = pick(dark);
      logo.fg = pick(light);
    } else {
      logo.bg = pick(light);
      logo.fg = pick(dark);
    }
    if (logo.bg >= LOGO_COLORS.length) logo.bg = 0;
    out.push({
      code,
      name: NAMES[i],
      logo,
      persona,
      skill: lo + rnd() * (hi - lo),
      bornAt,
      tz: rnd() < 0.6 ? 3 : 4,
      heroes,
      pet: rnd() < 0.7 ? { kind: rnd() < 0.55 ? 'cat' : 'dog', skin: Math.floor(rnd() * 4), name: pick(PET_NAMES) } : null,
      keep: persona === 'pro' ? i : persona === 'steady' ? 10 + i : 40 + i,
    });
  }
  PROFILES = out;
  return out;
}

function initials(name: string): string {
  return name
    .split(/[\s&№]+/)
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function isNpcCode(code: string): boolean {
  return npcProfiles().some((p) => p.code === code);
}

export function npcProfile(code: string): NpcProfile | undefined {
  return npcProfiles().find((p) => p.code === code);
}

// ---------- жизнь соседа ----------

export interface NpcEvent {
  at: number;
  kind: 'opened' | 'level_up';
  level?: number;
}

export interface NpcState {
  level: number;
  money: number;
  rating: number;
  today: { day: string; points: number };
  week: { id: string; points: number };
  /** Очки прошлой недели — для итогов недели. */
  lastWeek: { id: string; points: number };
  all: number;
  shifts: number;
  events: NpcEvent[];
  retryAt: number;
}

/** Гостей за смену по уровню (как у живых: база + аудитория + бонус уровня). */
export function npcGuests(level: number): number {
  return Math.min(14 + level, 6 + 2 * (level - 1));
}

/** Сколько оседает в бюджете за смену (часть уходит на зал и технику). */
const NET_PER_SHIFT = [450, 560, 650, 780, 925];
const NET_KEEP = 0.5;

const cache = new Map<string, { hour: number; state: NpcState }>();

/** Состояние соседа на момент at: прогоняем его жизнь по часам с рождения. */
export function npcState(p: NpcProfile, at: number): NpcState {
  const hourNow = Math.floor(at / HOUR);
  const hit = cache.get(p.code);
  if (hit && hit.hour === hourNow) return hit.state;
  const s: NpcState = { level: 1, money: 0, rating: 3.6, today: { day: '', points: 0 }, week: { id: '', points: 0 }, lastWeek: { id: '', points: 0 }, all: 0, shifts: 0, events: [], retryAt: 0 };
  if (at < p.bornAt) return s;
  s.events.push({ at: p.bornAt, kind: 'opened' });
  const firstHour = Math.floor(p.bornAt / HOUR);
  let dayRnd = mulberry32(0);
  let dayFactor = 1;
  let curDay = -1;
  for (let h = firstHour; h <= hourNow; h++) {
    const t = h * HOUR;
    const day = Math.floor(t / DAY);
    if (day !== curDay) {
      curDay = day;
      dayRnd = mulberry32(hashString(`${p.code}:${day}`));
      // У всех бывают дни получше и похуже, а у «иногда» — пропуски
      dayFactor = p.persona === 'pro' ? 0.85 + dayRnd() * 0.3 : 0.6 + dayRnd() * 0.8;
      if (p.persona === 'casual' && dayRnd() < 0.35) dayFactor = 0;
      const dk = dayKey(t);
      if (s.today.day !== dk) s.today = { day: dk, points: 0 };
      const wk = weekId(t);
      if (s.week.id !== wk) {
        if (s.week.id) s.lastWeek = { ...s.week };
        s.week = { id: wk, points: 0 };
      }
    }
    const localHour = (((h + p.tz) % 24) + 24) % 24;
    const dayIndex = Math.floor((t - p.bornAt) / DAY);
    const weekday = (Math.floor((t + p.tz * HOUR) / DAY) + 4) % 7; // 1 января 1970 — четверг
    const expected = (shiftsPerDay(p, dayIndex, weekday, s) * dayFactor * HOUR_W[localHour]) / HOUR_SUM;
    // Текущий час прогоняем только до текущей минуты
    const frac = h === hourNow ? (at - t) / HOUR : 1;
    let n = Math.floor(expected * frac + dayRnd());
    if (expected * frac <= 0) n = 0;
    for (let k = 0; k < n; k++) shift(s, p, t + Math.floor((k + 0.5) * (HOUR / (n + 1))), dayRnd);
  }
  cache.set(p.code, { hour: hourNow, state: s });
  return s;
}

function shift(s: NpcState, p: NpcProfile, at: number, rnd: () => number) {
  const guests = npcGuests(s.level);
  const coop = 1.2;
  let pts = 0;
  let satSum = 0;
  for (let g = 0; g < guests; g++) {
    const r = rnd();
    let sat: number;
    if (r < p.skill) sat = 0.75 + rnd() * 0.25;
    else if (r < p.skill + (1 - p.skill) * 0.6) sat = 0.3;
    else sat = 0;
    satSum += sat;
    pts += Math.round(sat * 10 * coop);
  }
  const avg = satSum / guests;
  s.today.points += pts;
  s.week.points += pts;
  s.all += pts;
  s.shifts++;
  s.money += NET_PER_SHIFT[s.level - 1] * NET_KEEP * (0.6 + 0.4 * avg);
  // Рейтинг тянется к качеству смен: у профи к 4,8–5, у новичков к 4
  const target = Math.min(4.92, 3.4 + 1.75 * p.skill + (avg - 0.75));
  s.rating += (target - s.rating) * 0.08;
  // Переход на уровень: деньги, рейтинг и экзамен (шанс — мастерство)
  if (s.level < LEVELS.length && at >= s.retryAt) {
    const next = LEVELS[s.level];
    const fee = Math.round(next.cost * 0.05);
    if (s.money >= next.cost + fee && s.rating >= next.rating) {
      s.money -= fee;
      if (rnd() < p.skill * p.skill) {
        s.money -= next.cost;
        s.level++;
        s.events.push({ at, kind: 'level_up', level: s.level });
      } else s.retryAt = at + DAY;
    }
  }
}

/** Какие соседи видны сейчас: родились и не «закрылись на ремонт» из-за прихода живых. */
export function visibleNpcs(at: number, realActive: number): NpcProfile[] {
  const slots = Math.max(0, BOARD_TARGET - realActive);
  return npcProfiles()
    .filter((p) => p.bornAt <= at)
    .sort((a, b) => a.keep - b.keep)
    .slice(0, slots);
}

// ---------- витрина: карточка кофейни ----------

export interface CafeCard {
  code: string;
  name: string;
  logo: Logo;
  level: number;
  rating: number;
  /** Очки за всё время. */
  points: number;
  team: { name: string; avatar?: number; role: 'barista' | 'manager' }[];
  hall: Record<string, string>;
  wall: string;
  floor: string;
  levels: Record<CafeSlot, number>;
  pet: { kind: 'cat' | 'dog'; skin: number; name: string; mood: number } | null;
  likes: number;
  tips: number;
  openedAt: number;
}

/** Карточка соседа: зал и техника по уровню, команда по размеру уровня. */
export function npcCard(p: NpcProfile, at: number): CafeCard {
  const s = npcState(p, at);
  const rnd = mulberry32(hashString(`${p.code}:card:${s.level}`));
  const hall: Record<string, string> = {};
  const maxTier = Math.min(2, Math.floor((s.level - 1) / 2) + (p.persona === 'pro' ? 1 : 0));
  for (const slot of Object.keys(HALL_SLOTS)) {
    const opts = HALL_ITEMS.filter((h) => h.slot === slot && h.tier <= maxTier);
    if (!opts.length) continue;
    // Чем выше уровень, тем больше мест занято
    if (rnd() > 0.5 + 0.12 * s.level) continue;
    hall[slot] = opts[Math.floor(rnd() * opts.length)].id;
  }
  const levels = Object.fromEntries(CAFE_SLOT_ORDER.map((sl) => [sl, Math.max(1, Math.min(3, Math.round(s.level * 0.6 + rnd() * 0.8)))])) as Record<CafeSlot, number>;
  const team = p.heroes.slice(0, Math.min(p.heroes.length, LEVELS[s.level - 1].team)).map((h) => ({ name: h.name, avatar: h.avatar, role: h.role }));
  const days = Math.max(0, (at - p.bornAt) / DAY);
  const likeRnd = mulberry32(hashString(`${p.code}:likes`));
  return {
    code: p.code,
    name: p.name,
    logo: p.logo,
    level: s.level,
    rating: Math.round(s.rating * 10) / 10,
    points: s.all,
    team,
    hall,
    wall: HALL_WALLS[Math.floor(rnd() * HALL_WALLS.length)].id,
    floor: HALL_FLOORS[Math.floor(rnd() * HALL_FLOORS.length)].id,
    levels,
    pet: p.pet ? { ...p.pet, mood: 55 + Math.round(mulberry32(hashString(`${p.code}:${dayKey(at)}`))() * 45) } : null,
    likes: Math.floor(days * (0.4 + likeRnd() * 1.2) * (p.persona === 'pro' ? 2.2 : 1)),
    tips: Math.floor(days * (0.1 + likeRnd() * 0.4)),
    openedAt: p.bornAt,
  };
}

// ---------- лента «Город» ----------

export interface CityEvent {
  at: number;
  kind: 'opened' | 'level_up' | 'cup_day' | 'week_top';
  cafe: string;
  code?: string;
  level?: number;
  who?: string;
  score?: number;
}

/** События соседей за последние дни. */
export function npcEvents(at: number, realActive: number, sinceMs = 3 * DAY): CityEvent[] {
  const out: CityEvent[] = [];
  for (const p of visibleNpcs(at, realActive)) {
    const s = npcState(p, at);
    for (const e of s.events) if (e.at >= at - sinceMs && e.at <= at) out.push({ at: e.at, kind: e.kind, cafe: p.name, code: p.code, level: e.level });
  }
  return out;
}

/** Чемпион Кубка дня среди соседей (если живые его не перебили). */
export function npcCupChampion(dayStart: number): { who: string; cafe: string; score: number; avatar: number } {
  const rnd = mulberry32(hashString(`cupday:${dayKey(dayStart)}`));
  const pros = npcProfiles().filter((p) => p.persona === 'pro' || p.persona === 'steady');
  const p = pros[Math.floor(rnd() * pros.length)];
  const h = p.heroes[Math.floor(rnd() * Math.min(3, p.heroes.length))];
  return { who: h.name, cafe: p.name, score: 9300 + Math.floor(rnd() * 1000), avatar: h.avatar };
}

/** Герои соседей — соперники в Кубке. */
export function npcCupHeroes(): { name: string; avatar: number; cafe: string }[] {
  return npcProfiles().flatMap((p) => p.heroes.map((h) => ({ name: h.name, avatar: h.avatar, cafe: p.name })));
}
