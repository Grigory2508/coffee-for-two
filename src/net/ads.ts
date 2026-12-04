// Реклама за награду (AdsGram, как в New Life 2). blockId задаётся в VITE_ADSGRAM_BLOCK при сборке.
// Без blockId (локальная разработка) — заглушка с подтверждением, сервер такую «рекламу» не примет.

interface AdsgramController {
  show(): Promise<{ done: boolean; description: string; state: string; error: boolean }>;
}
declare global {
  interface Window {
    Adsgram?: { init(o: { blockId: string; debug?: boolean }): AdsgramController };
  }
}

const BLOCK = (import.meta.env.VITE_ADSGRAM_BLOCK as string | undefined) ?? '';
let ctrl: AdsgramController | null = null;
let loading: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  if (window.Adsgram) return Promise.resolve();
  loading ??= new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'https://sad.adsgram.ai/js/sad.min.js';
    sc.onload = () => res();
    sc.onerror = () => {
      loading = null;
      rej(new Error('ad_load'));
    };
    document.head.appendChild(sc);
  });
  return loading;
}

export function adsAvailable(): boolean {
  return !!BLOCK || import.meta.env.DEV || location.hostname === 'localhost';
}

/** Показать видео за награду. Возвращает «доказательство» для сервера или бросает ошибку (не досмотрел / не загрузилась). */
export async function showRewardedAd(): Promise<string> {
  if (!BLOCK) {
    if (!confirm('Реклама (заглушка для разработки): засчитать просмотр?')) throw new Error('ad_skipped');
    return 'mock';
  }
  await loadSdk();
  ctrl ??= window.Adsgram!.init({ blockId: BLOCK });
  const r = await ctrl.show().catch((e) => {
    throw new Error(e?.description || 'ad_failed');
  });
  if (!r.done) throw new Error('ad_skipped');
  return 'adsgram';
}
