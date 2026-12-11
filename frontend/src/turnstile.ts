/**
 * Cloudflare Turnstile — CAPTCHA на создании гостевой сессии и регистрации.
 *
 * Включается ключом сайта VITE_TURNSTILE_SITE_KEY при сборке. Без ключа
 * функции ниже ничего не делают, и запросы уходят как раньше.
 *
 * Виджет почти всегда невидим: Cloudflare показывает его, только если
 * сомневается, что перед ним человек (appearance: 'interaction-only').
 * Тогда виджет появляется по центру экрана поверх затемнения, и пока
 * человек отвечает, таймер ожидания не идёт.
 */

const SITE_KEY: string = String(
  import.meta.env.VITE_TURNSTILE_SITE_KEY || '',
).trim();

const SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Заголовок, в котором backend ждёт токен. Не `cf-…`: такие заголовки
 * Cloudflare вырезает по дороге к серверу.
 */
export const TURNSTILE_HEADER = 'x-turnstile-token';

/** Ожидание невидимой проверки. */
const TOKEN_TIMEOUT_MS = 30_000;

/** Ожидание, пока человек проходит видимую проверку. */
const INTERACTIVE_TIMEOUT_MS = 180_000;

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      appearance?: 'always' | 'execute' | 'interaction-only';
      callback: (token: string) => void;
      'error-callback'?: () => void;
      'expired-callback'?: () => void;
      'before-interactive-callback'?: () => void;
      'after-interactive-callback'?: () => void;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }

    const script: HTMLScriptElement = document.createElement('script');

    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error('Turnstile is unavailable'));
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Turnstile failed to load'));
    };

    document.head.appendChild(script);
  });

  return scriptPromise;
}

/**
 * Получает одноразовый токен Turnstile. null — CAPTCHA выключена.
 *
 * Токен одноразовый, поэтому виджет создаётся на каждый запрос и
 * удаляется после получения токена.
 */
export async function getTurnstileToken(): Promise<string | null> {
  if (!SITE_KEY) {
    return null;
  }

  const turnstile: TurnstileApi = await loadScript();

  // Затемнение появляется, только если Cloudflare попросил человека
  // пройти проверку. Без него виджет не виден и места не занимает.
  const overlay: HTMLDivElement = document.createElement('div');

  overlay.className = 'turnstile-overlay';
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '10000',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'transparent',
    pointerEvents: 'none',
  });

  const container: HTMLDivElement = document.createElement('div');

  container.className = 'turnstile-container';
  container.style.pointerEvents = 'auto';
  overlay.appendChild(container);
  document.body.appendChild(overlay);

  let widgetId: string | null = null;

  try {
    return await new Promise<string>((resolve, reject) => {
      const fail = (): void => reject(new Error('Captcha timed out'));
      let timer: number = window.setTimeout(fail, TOKEN_TIMEOUT_MS);

      widgetId = turnstile.render(container, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        callback: (token: string) => {
          window.clearTimeout(timer);
          resolve(token);
        },
        'error-callback': () => {
          window.clearTimeout(timer);
          reject(new Error('Captcha failed'));
        },
        'expired-callback': () => {
          window.clearTimeout(timer);
          reject(new Error('Captcha expired'));
        },
        'before-interactive-callback': () => {
          // Человеку нужно время: даём больше и показываем затемнение.
          window.clearTimeout(timer);
          timer = window.setTimeout(fail, INTERACTIVE_TIMEOUT_MS);
          overlay.style.background = 'rgba(0, 0, 0, 0.35)';
          overlay.style.pointerEvents = 'auto';
        },
      });
    });
  } finally {
    if (widgetId !== null) {
      turnstile.remove(widgetId);
    }

    overlay.remove();
  }
}

/** Заголовки запроса с токеном Turnstile, если CAPTCHA включена. */
export async function turnstileHeaders(): Promise<Record<string, string>> {
  const token: string | null = await getTurnstileToken();

  return token ? { [TURNSTILE_HEADER]: token } : {};
}
