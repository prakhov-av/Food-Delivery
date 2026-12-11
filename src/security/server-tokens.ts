import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import jwt, { JwtPayload } from 'jsonwebtoken';

/**
 * Проверка токенов, которые выдаёт сам сервер, без обращения к базе.
 *
 * Зачем: счётчики лимитов ключуются по идентичности клиента. Если ключ
 * берётся из значения, которое клиент может придумать сам, — бот меняет
 * его в каждом запросе и получает новый счётчик. Поэтому идентичностью
 * считается только то, что сервер подписал: JWT и подписанный токен
 * гостевой сессии. Всё остальное — анонимный клиент, считается по адресу.
 */

/** Разделитель случайной части и подписи в токене гостевой сессии. */
const GUEST_TOKEN_SEPARATOR = '.';

/** Длина случайной части токена гостевой сессии, байт. */
const GUEST_TOKEN_RANDOM_BYTES = 32;

/**
 * Секрет подписи гостевых токенов.
 *
 * Отдельная переменная не обязательна: секрет выводится из
 * JWT_ACCESS_SECRET через HMAC с меткой, чтобы один и тот же ключ
 * не использовался в двух разных схемах напрямую.
 */
function guestTokenSecret(): string | null {
  const explicit: string | undefined = process.env.GUEST_SESSION_SECRET;

  if (explicit && explicit.length > 0) {
    return explicit;
  }

  const jwtSecret: string | undefined = process.env.JWT_ACCESS_SECRET;

  if (!jwtSecret) {
    return null;
  }

  return createHmac('sha256', jwtSecret)
    .update('guest-session-token-v1')
    .digest('hex');
}

function sign(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const a: Buffer = Buffer.from(left);
  const b: Buffer = Buffer.from(right);

  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Создаёт токен гостевой сессии: случайная часть и её подпись.
 *
 * В базе по-прежнему хранится SHA-256 всего токена, поэтому формат
 * хранения не меняется: старые токены без подписи продолжают работать
 * для доступа к сессии, но для лимитов считаются анонимными.
 */
export function createGuestToken(): string {
  const random: string = randomBytes(GUEST_TOKEN_RANDOM_BYTES).toString('hex');
  const secret: string | null = guestTokenSecret();

  if (secret === null) {
    return random;
  }

  return `${random}${GUEST_TOKEN_SEPARATOR}${sign(random, secret)}`;
}

/** Токен гостевой сессии выдан этим сервером. */
export function isSignedGuestToken(token: string): boolean {
  const secret: string | null = guestTokenSecret();

  if (secret === null) {
    return false;
  }

  const separatorIndex: number = token.indexOf(GUEST_TOKEN_SEPARATOR);

  if (separatorIndex <= 0) {
    return false;
  }

  const random: string = token.slice(0, separatorIndex);
  const signature: string = token.slice(separatorIndex + 1);

  return safeEqual(signature, sign(random, secret));
}

/**
 * Почта из access-токена, только если подпись и срок действительны.
 *
 * Раньше почта читалась из payload без проверки подписи: бот подставлял
 * любую почту в самодельный JWT и получал новый счётчик на каждый запрос.
 */
export function verifiedAccessTokenEmail(token: string): string | null {
  const secret: string | undefined = process.env.JWT_ACCESS_SECRET;

  if (!secret) {
    return null;
  }

  let payload: string | JwtPayload;

  try {
    payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }

  if (
    payload !== null &&
    typeof payload === 'object' &&
    typeof payload.email === 'string'
  ) {
    return payload.email;
  }

  return null;
}
