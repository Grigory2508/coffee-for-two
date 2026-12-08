import { type Logo, type Role } from '../core/content';
import { activeReal, cityFeed, mergeBoards, npcCardByCode, realCard, type CafeCard, type CityEvent, type RealRow } from '../core/social';
import { apply, createCafe, migrate, type ApplyResult } from '../core/engine';
import { peekOf, type CafePeek } from '../core/peek';
import { applyWithHero, heroCard, migrateHero, newHero, noteCafe, type HeroCard, type HeroCommand, type HeroResult, type HeroState } from '../core/hero';
import { TIP_AMOUNT, applyHero } from '../core/heroRules';
import { GameError, type CafeState, type Command } from '../core/types';
import { now } from '../platform/clock';
import { config } from '../platform/config';
import type { Identity } from '../platform/identity';
import { tg } from '../platform/telegram';

export interface Backend {
  readonly mode: 'local' | 'remote';
  load(): Promise<CafeState | null>;
  create(cafeName: string, npcName: string, role: Role, logo?: Logo): Promise<CafeState>;
  /** Подать заявку в кофейню с выбранной ролью. */
  apply(invite: Invite, role: Role): Promise<void>;
  cancelApplication(invite: Invite): Promise<void>;
  /** Войти в кофейню, где игрок уже сотрудник (после одобрения заявки). */
  enter(invite: Invite): Promise<CafeState | null>;
  /** Короткая информация о кофейне для экрана приглашения. */
  peek(invite: Invite): Promise<CafePeek | null>;
  send(cmd: Command): Promise<ApplyResult & { hero?: HeroState }>;
  /** Герой игрока — есть всегда, даже без кофейни. */
  hero(): Promise<HeroState>;
  /** Команда героя: покупки, инвентарь, дом, питомец, сундучки, Кубок. */
  heroSend(cmd: HeroCommand): Promise<HeroResult>;
  /** Карточка чужого героя. */
  heroCard(player: string): Promise<HeroCard | null>;
  subscribe(cb: (s: CafeState) => void): () => void;
  leave(): Promise<void>;
  /** Рейтинги кофеен: сегодня, неделя, всё время. */
  ratings(): Promise<Ratings>;
  /** Карточка любой кофейни из рейтинга. */
  cafeCard(code: string): Promise<CafeCard | null>;
  /** Лента «Город». */
  city(): Promise<CityEvent[]>;
  /** Купить пачку самоцветов за Stars. Возвращает статус оплаты. */
  buyGems(pack: string): Promise<'paid' | 'cancelled' | 'failed' | 'pending'>;
}

export interface RatingRow {
  code: string;
  name: string;
  logo: Logo | null;
  points: number;
  you: boolean;
}

export interface Ratings {
  today: RatingRow[];
  week: RatingRow[];
  all: RatingRow[];
}

export interface Invite {
  code: string;
  key: string;
}

export type { CafePeek } from '../core/peek';

/** Заявка, ожидающая одобрения, — помним между запусками. */
export const pendingInvite = {
  get(): string | null {
    try {
      return localStorage.getItem('cft:pending');
    } catch {
      return null;
    }
  },
  set(param: string | null) {
    try {
      if (param) localStorage.setItem('cft:pending', param);
      else localStorage.removeItem('cft:pending');
    } catch {
      /* ignore */
    }
  },
};

const ALPHABET ='ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newCafeCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** Ссылка-приглашение. С настроенным ботом — Direct Link Mini App, иначе ссылка на веб-версию. */
export function inviteLink(code: string, key: string): string {
  const param = `cafe_${code}_${key}`;
  if (config.botUsername) return `https://t.me/${config.botUsername}/${config.appShortName}?startapp=${param}`;
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('startapp', param);
  return url.toString();
}

export function parseInviteParam(p: string | null): Invite | null {
  if (!p) return null;
  const m = /^cafe_([A-Z0-9]{4,16})(?:_([A-Z0-9]{3,10}))?$/.exec(p);
  return m ? { code: m[1], key: m[2] ?? '' } : null;
}

// ---------- локальный режим: localStorage + BroadcastChannel ----------

const cafeKey = (code: string) => `cft:cafe:${code}`;
const heroKey = (id: string) => `cft:hero:${id}`;
const memberKey = (id: string) => `cft:member:${id}`;

export class LocalBackend implements Backend {
  readonly mode = 'local' as const;
  private chan: BroadcastChannel | null = null;

  constructor(private me: Identity) {
    try {
      this.chan = new BroadcastChannel('cft');
    } catch {
      this.chan = null;
    }
  }

  private read(code: string): CafeState | null {
    const raw = localStorage.getItem(cafeKey(code));
    return raw ? migrate(JSON.parse(raw) as CafeState) : null;
  }

  private write(s: CafeState) {
    localStorage.setItem(cafeKey(s.code), JSON.stringify(s));
    this.chan?.postMessage({ code: s.code, version: s.version });
  }

  private myCode(): string | null {
    return localStorage.getItem(memberKey(this.me.id));
  }

  private readHero(id = this.me.id): HeroState | null {
    const raw = localStorage.getItem(heroKey(id));
    return raw ? migrateHero(JSON.parse(raw) as HeroState) : null;
  }

  private writeHero(h: HeroState) {
    localStorage.setItem(heroKey(h.id), JSON.stringify(h));
  }

  async hero() {
    let h = this.readHero();
    if (!h) {
      h = newHero(this.me.id, this.me.name, now());
      this.writeHero(h);
    }
    return h;
  }

  async heroSend(cmd: HeroCommand) {
    if ((cmd.type === 'heroLike' || cmd.type === 'heroTip') && this.read(cmd.code)?.players.some((p) => p.id === this.me.id)) throw new GameError('own_cafe');
    const r = applyHero(await this.hero(), cmd, now());
    this.writeHero(r.hero);
    // Лайк и чаевые живой кофейне — системной командой в её состояние
    if (cmd.type === 'heroLike' || cmd.type === 'heroTip') {
      const target = this.read(cmd.code);
      if (target) {
        const res = apply(target, { actor: 'system', at: now(), cmd: cmd.type === 'heroLike' ? { type: 'neighborLike', from: r.hero.name } : { type: 'neighborTip', from: r.hero.name, amount: TIP_AMOUNT } });
        this.write(res.state);
      }
    }
    return r;
  }

  /** Все кофейни в этом браузере (для рейтинга и ленты без сервера). */
  private allCafes(): CafeState[] {
    const out: CafeState[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith('cft:cafe:')) continue;
      const st = this.read(k.slice('cft:cafe:'.length));
      if (st) out.push(st);
    }
    return out;
  }

  async cafeCard(code: string) {
    const at = now();
    const npc = npcCardByCode(code, at);
    if (npc) return npc;
    const st = this.read(code);
    return st ? realCard(st) : null;
  }

  async city() {
    const at = now();
    const cafes = this.allCafes();
    const rows = cafes.map(realRow);
    return cityFeed(
      at,
      cafes.map((c) => ({ code: c.code, name: c.name, createdAt: c.createdAt, levelUp: c.levelUp?.last ? { at: c.levelUp.last.at, pass: c.levelUp.last.pass, level: c.levelUp.last.level } : null })),
      activeReal(rows, at),
      null,
    );
  }

  async heroCard(player: string) {
    const h = this.readHero(player);
    return h ? heroCard(h) : null;
  }

  async load() {
    const code = this.myCode();
    if (!code) return null;
    const s = this.read(code);
    if (!s || !s.players.some((p) => p.id === this.me.id)) {
      localStorage.removeItem(memberKey(this.me.id));
      return null;
    }
    return s;
  }

  async create(cafeName: string, npcName: string, role: Role, logo?: Logo) {
    const s = createCafe({ code: newCafeCode(), owner: { id: this.me.id, name: this.me.name }, role, npcName, cafeName, logo, now: now() });
    this.write(s);
    localStorage.setItem(memberKey(this.me.id), s.code);
    const h = await this.hero();
    noteCafe(h, s, now());
    this.writeHero(h);
    return s;
  }

  async apply(inv: Invite, role: Role) {
    const s = this.read(inv.code);
    if (!s) throw new GameError('cafe_not_found');
    const r = apply(s, { actor: this.me.id, at: now(), cmd: { type: 'apply', player: { id: this.me.id, name: this.me.name }, key: inv.key, role } });
    this.write(r.state);
  }

  async cancelApplication(inv: Invite) {
    const s = this.read(inv.code);
    if (!s) return;
    const r = apply(s, { actor: this.me.id, at: now(), cmd: { type: 'cancelApplication' } });
    this.write(r.state);
  }

  async enter(inv: Invite) {
    const s = this.read(inv.code);
    if (!s || !s.players.some((p) => p.id === this.me.id)) return null;
    localStorage.setItem(memberKey(this.me.id), inv.code);
    return s;
  }

  async peek(inv: Invite) {
    const s = this.read(inv.code);
    return s ? peekOf(s, this.me.id, inv.key) : null;
  }

  async send(cmd: Command) {
    const code = this.myCode();
    if (!code) throw new GameError('no_cafe');
    const s = this.read(code);
    if (!s) throw new GameError('cafe_not_found');
    const { res, hero } = applyWithHero(s, await this.hero(), cmd, now());
    this.write(res.state);
    this.writeHero(hero);
    return { ...res, hero };
  }

  subscribe(cb: (s: CafeState) => void) {
    const reload = () => {
      const code = this.myCode();
      const s = code ? this.read(code) : null;
      if (s) cb(s);
    };
    const onMsg = () => reload();
    const onStorage = (e: StorageEvent) => {
      if (e.key?.startsWith('cft:')) reload();
    };
    this.chan?.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);
    return () => {
      this.chan?.removeEventListener('message', onMsg);
      window.removeEventListener('storage', onStorage);
    };
  }

  async leave() {
    localStorage.removeItem(memberKey(this.me.id));
  }

  async ratings() {
    // Без сервера: кофейни этого браузера + соседи
    return mergeBoards(this.allCafes().map(realRow), now(), this.myCode());
  }

  async buyGems(pack: string) {
    // Без Telegram оплату имитируем отладочной командой
    await this.send({ type: 'debugGems', pack });
    return 'paid' as const;
  }
}

/** Живая кофейня → строка рейтинга. */
function realRow(c: CafeState): RealRow {
  return { code: c.code, name: c.name, logo: c.logo, today: c.today ?? null, weekId: c.week.id, week: c.week.points, all: c.stats.points ?? 0 };
}

// ---------- серверный режим: Supabase Edge Function (supabase/functions/api) ----------

export class RemoteBackend implements Backend {
  readonly mode = 'remote' as const;
  private last: CafeState | null = null;

  private async call<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(config.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg.initData },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ error: { code: 'network' } }));
    if (!res.ok || data.error) throw new GameError(data.error?.code ?? 'network', data.error?.params ?? {});
    return data as T;
  }

  private lastHero: HeroState | null = null;

  async load() {
    const r = await this.call<{ state: CafeState | null; hero?: HeroState }>({ op: 'load' });
    this.last = r.state;
    if (r.hero) this.lastHero = r.hero;
    return r.state;
  }

  async hero() {
    if (this.lastHero) return this.lastHero;
    const r = await this.call<{ hero: HeroState }>({ op: 'hero' });
    this.lastHero = r.hero;
    return r.hero;
  }

  async heroSend(cmd: HeroCommand) {
    const r = await this.call<HeroResult>({ op: 'heroCmd', cmd });
    this.lastHero = r.hero;
    return r;
  }

  async heroCard(player: string) {
    const r = await this.call<{ card: HeroCard | null }>({ op: 'heroCard', player });
    return r.card;
  }

  async create(cafeName: string, npcName: string, role: Role, logo?: Logo) {
    const r = await this.call<{ state: CafeState }>({ op: 'create', cafeName, npcName, role, logo });
    this.last = r.state;
    return r.state;
  }

  async apply(inv: Invite, role: Role) {
    await this.call({ op: 'apply', code: inv.code, key: inv.key, role });
  }

  async cancelApplication(inv: Invite) {
    await this.call({ op: 'cancel', code: inv.code });
  }

  async enter(_inv: Invite) {
    return this.load();
  }

  async peek(inv: Invite) {
    const r = await this.call<{ peek: CafePeek | null }>({ op: 'peek', code: inv.code, key: inv.key });
    return r.peek;
  }

  async send(cmd: Command) {
    const r = await this.call<ApplyResult & { hero?: HeroState }>({ op: 'cmd', cmd, version: this.last?.version });
    this.last = r.state;
    if (r.hero) this.lastHero = r.hero;
    return r;
  }

  subscribe(cb: (s: CafeState) => void) {
    // Реалтайм не нужен: игра асинхронная. Опрашиваем раз в 15 с и при возврате в приложение.
    const poll = async () => {
      try {
        const s = await this.load();
        if (s) cb(s);
      } catch {
        /* офлайн — попробуем позже */
      }
    };
    const timer = window.setInterval(poll, 15_000);
    const onVis = () => document.visibilityState === 'visible' && poll();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }

  async leave() {
    await this.call({ op: 'leave' });
  }

  async ratings() {
    return this.call<Ratings>({ op: 'ratings' });
  }

  async cafeCard(code: string) {
    const r = await this.call<{ card: CafeCard | null }>({ op: 'cafeCard', code });
    return r.card;
  }

  async city() {
    const r = await this.call<{ events: CityEvent[] }>({ op: 'city' });
    return r.events;
  }

  async buyGems(pack: string) {
    const r = await this.call<{ url: string }>({ op: 'invoice', pack });
    return tg.openInvoice(r.url);
  }
}

export function makeBackend(me: Identity): Backend {
  return config.apiUrl && tg.inTelegram ? new RemoteBackend() : new LocalBackend(me);
}
