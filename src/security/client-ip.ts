import { createHash, timingSafeEqual } from 'crypto';
import { isIP } from 'net';
import type { Request } from 'express';
import { isSignedGuestToken, verifiedAccessTokenEmail } from './server-tokens';

/**
 * Определение клиента для троттлинга и журнала аудита.
 *
 * Схема трафика в проде:
 *
 *   браузер → Cloudflare → nginx фронта → Cloudflare → API
 *
 * API стоит на DigitalOcean App Platform, а она сама принимает трафик
 * только через Cloudflare. Поэтому:
 *  - `CF-Connecting-IP` у API подделать нельзя: Cloudflare перезаписывает
 *    его адресом того, кто к нему подключился;
 *  - для запросов через фронт этим адресом будет сам nginx фронта, а не
 *    пользователь. Настоящий адрес пользователя nginx передаёт в
 *    `X-Client-IP`;
 *  - `X-Client-IP` — обычный заголовок: напрямую в API его может прислать
 *    кто угодно. Поэтому он принимается только вместе с секретом
 *    `X-Proxy-Secret`, который знает только nginx фронта.
 *
 * Без `TRUSTED_PROXY_SECRET` в окружении включается переходный режим:
 * `X-Client-IP` принимается как раньше. Это сделано, чтобы выкладка
 * не сломала прод: секрет сначала добавляется во фронт, потом в API.
 * В переходном режиме адрес подделывается — режим нужен только на время
 * выкладки.
 */

/** Заголовок с реальным адресом клиента, который ставит nginx фронта. */
const CLIENT_IP_HEADER = 'x-client-ip';

/** Заголовок с секретом nginx фронта. */
const PROXY_SECRET_HEADER = 'x-proxy-secret';

/**
 * Заголовок DigitalOcean App Platform с адресом клиента. App Platform
 * стоит за Cloudflare и сам ставит этот заголовок на своём входе.
 */
const DIGITALOCEAN_IP_HEADER = 'do-connecting-ip';

/** Заголовок Cloudflare с реальным адресом клиента. */
const CLOUDFLARE_IP_HEADER = 'cf-connecting-ip';

/** Cookie гостевой сессии. */
const GUEST_SESSION_COOKIE = 'guest-session';

/** Cookie с JWT зарегистрированного пользователя. */
const ACCESS_TOKEN_COOKIE = 'access-token';

/**
 * Возвращает значение заголовка запроса или null,
 * если заголовка нет или он пустой.
 */
function readHeader(value: string | string[] | undefined): string | null {
  const raw: string | undefined = Array.isArray(value) ? value[0] : value;

  if (raw === undefined) {
    return null;
  }

  const trimmed: string = raw.trim();

  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Возвращает значение cookie по имени или null.
 */
function readCookie(
  cookieHeader: string | undefined,
  cookieName: string,
): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(';')) {
    const separatorIndex: number = part.indexOf('=');

    if (separatorIndex === -1) {
      continue;
    }

    if (part.slice(0, separatorIndex).trim() !== cookieName) {
      continue;
    }

    try {
      return decodeURIComponent(part.slice(separatorIndex + 1).trim());
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Проверяет, что значение — IP-адрес.
 * Нужно, чтобы случайная строка из заголовка не попала в журнал и счётчик.
 */
function looksLikeIp(value: string): boolean {
  return isIP(value) !== 0;
}

function safeEqual(left: string, right: string): boolean {
  const a: Buffer = Buffer.from(left);
  const b: Buffer = Buffer.from(right);

  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Запрос пришёл от nginx фронта, а не от клиента напрямую.
 *
 * null — секрет не настроен (переходный режим).
 */
function cameFromTrustedProxy(request: Request): boolean | null {
  const expected: string | undefined = process.env.TRUSTED_PROXY_SECRET;

  if (!expected) {
    return null;
  }

  const received: string | null = readHeader(
    request.headers[PROXY_SECRET_HEADER],
  );

  return received !== null && safeEqual(received, expected);
}

/**
 * Определяет реальный адрес клиента.
 *
 * Порядок:
 *  1. `X-Client-IP`, если запрос пришёл от nginx фронта (секрет совпал);
 *  2. `DO-Connecting-IP` — его ставит вход DigitalOcean App Platform;
 *  3. `CF-Connecting-IP` — его ставит Cloudflare, подделать нельзя;
 *  4. адрес соединения.
 */
export function resolveClientIp(request: Request): string {
  const trusted: boolean | null = cameFromTrustedProxy(request);

  // Переходный режим (секрет не задан) — старое поведение.
  if (trusted !== false) {
    const fromFrontendProxy: string | null = readHeader(
      request.headers[CLIENT_IP_HEADER],
    );

    if (fromFrontendProxy !== null && looksLikeIp(fromFrontendProxy)) {
      return fromFrontendProxy;
    }
  }

  const fromDigitalOcean: string | null = readHeader(
    request.headers[DIGITALOCEAN_IP_HEADER],
  );

  if (fromDigitalOcean !== null && looksLikeIp(fromDigitalOcean)) {
    return fromDigitalOcean;
  }

  const fromCloudflare: string | null = readHeader(
    request.headers[CLOUDFLARE_IP_HEADER],
  );

  if (fromCloudflare !== null && looksLikeIp(fromCloudflare)) {
    return fromCloudflare;
  }

  return request.ip ?? request.socket?.remoteAddress ?? 'unknown';
}

/**
 * Ключ адреса для счётчиков.
 *
 * IPv4 — адрес целиком. IPv6 — префикс /64: провайдер выдаёт клиенту
 * целую подсеть /64, и внутри неё у атакующего 2^64 адресов. Считать по
 * полному IPv6 — то же самое, что не считать вовсе.
 *
 * Адрес IPv4, записанный как IPv6 (`::ffff:1.2.3.4`), сводится к IPv4.
 */
export function ipBucket(ip: string): string {
  const mapped: RegExpMatchArray | null = ip.match(
    /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i,
  );

  if (mapped) {
    return mapped[1];
  }

  if (isIP(ip) !== 6) {
    return ip;
  }

  return `${expandIpv6(ip).slice(0, 4).join(':')}::/64`;
}

/** Разворачивает IPv6 в восемь групп по четыре цифры. */
function expandIpv6(ip: string): string[] {
  // Зона (fe80::1%eth0) к адресу не относится.
  const withoutZone: string = ip.split('%')[0].toLowerCase();
  const [head, tail] = withoutZone.split('::');
  const headGroups: string[] = head ? head.split(':') : [];
  const tailGroups: string[] =
    tail !== undefined && tail ? tail.split(':') : [];

  // Хвост в виде IPv4 (::ffff:1.2.3.4 уже обработан выше) занимает две группы.
  const normalize = (groups: string[]): string[] =>
    groups.flatMap((group: string): string[] => {
      if (group.includes('.')) {
        const octets: number[] = group.split('.').map(Number);

        return [
          ((octets[0] << 8) | octets[1]).toString(16),
          ((octets[2] << 8) | octets[3]).toString(16),
        ];
      }

      return [group];
    });

  const left: string[] = normalize(headGroups);
  const right: string[] = normalize(tailGroups);
  const missing: number =
    tail === undefined ? 0 : 8 - left.length - right.length;

  return [...left, ...Array<string>(missing).fill('0'), ...right].map(
    (group: string): string => group.padStart(4, '0'),
  );
}

/**
 * Хеширует идентификатор, чтобы в ключах троттлинга
 * и в журнале не лежали почты и токены в открытом виде.
 */
function hashIdentifier(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Идентификатор клиента для троттлинга.
 *
 * Идентичностью считается только то, что подписал сервер:
 *  1. access-token с действительной подписью → пользователь;
 *  2. подписанный токен гостевой сессии → гость;
 *  3. всё остальное → адрес (IPv6 — по /64).
 *
 * Раньше сюда же шли неподписанный JWT и cookie `fd_device`, которую
 * ставит JavaScript фронта. Бот менял их в каждом запросе и получал новый
 * счётчик. Теперь самодельное значение не даёт новой идентичности:
 * клиент без подписанного токена считается по адресу.
 */
export function resolveThrottleTracker(request: Request): string {
  const cookies: string | undefined = request.headers.cookie;

  const accessToken: string | null = readCookie(cookies, ACCESS_TOKEN_COOKIE);

  if (accessToken) {
    const email: string | null = verifiedAccessTokenEmail(accessToken);

    if (email !== null) {
      return `user:${hashIdentifier(email.toLowerCase())}`;
    }
  }

  const guestToken: string | null = readCookie(cookies, GUEST_SESSION_COOKIE);

  if (guestToken && isSignedGuestToken(guestToken)) {
    return `guest:${hashIdentifier(guestToken)}`;
  }

  return resolveIpTracker(request);
}

/**
 * Идентификатор для троттлинга по адресу клиента.
 */
export function resolveIpTracker(request: Request): string {
  return `ip:${ipBucket(resolveClientIp(request))}`;
}

/**
 * Идентификатор для троттлинга по учётной записи.
 *
 * Перебор пароля ограничивается по конкретному аккаунту, а не по адресу:
 * иначе через общий адрес (офис, мобильный оператор)
 * один человек блокирует вход всем остальным.
 */
export function resolveAccountTracker(request: Request): string {
  const email: string | null = readBodyEmail(request);

  if (email !== null) {
    return `account:${hashIdentifier(email)}`;
  }

  return resolveIpTracker(request);
}

/** Почта из тела запроса, приведённая к нижнему регистру. */
export function readBodyEmail(request: Request): string | null {
  const body: unknown = request.body;
  const email: unknown =
    body !== null && typeof body === 'object'
      ? (body as { email?: unknown }).email
      : undefined;

  if (typeof email === 'string' && email.trim().length > 0) {
    return email.trim().toLowerCase();
  }

  return null;
}
