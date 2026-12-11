import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request } from 'express';
import { resolveClientIp } from './client-ip';

/** Заголовок, в котором фронт присылает токен Turnstile. */
/**
 * Заголовок с токеном Turnstile. Имя без префикса `cf-`: Cloudflare
 * вырезает такие заголовки из запросов посетителей, и токен до API
 * не доходил.
 */
export const TURNSTILE_HEADER = 'x-turnstile-token';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const VERIFY_TIMEOUT_MS = 5_000;

/** Длина токена по документации Cloudflare — не больше 2048 символов. */
const MAX_TOKEN_LENGTH = 2048;

/**
 * CAPTCHA Cloudflare Turnstile на точках, где создаётся новая идентичность
 * (гостевая сессия, регистрация).
 *
 * Счётчики защищают от лавины с одного адреса, но не от ботнета:
 * у него тысячи настоящих адресов. Turnstile делает каждую новую
 * идентичность платной для бота и почти незаметен для человека.
 *
 * Включается переменной TURNSTILE_SECRET_KEY. Без неё проверка
 * пропускается, чтобы выкладка не сломала сайт, пока фронт не начал
 * присылать токен (VITE_TURNSTILE_SITE_KEY при сборке фронта).
 *
 * Если сам Cloudflare недоступен, запрос пропускается, а в журнал пишется
 * предупреждение: атакующий не может вызвать сбой Cloudflare, а клиенты
 * не должны терять доступ из-за чужого сбоя. Остальные лимиты продолжают
 * работать.
 */
@Injectable()
export class TurnstileGuard implements CanActivate {
  private readonly logger: Logger = new Logger(TurnstileGuard.name);

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const secret: string | undefined = process.env.TURNSTILE_SECRET_KEY;

    if (!secret) {
      return true;
    }

    const request: Request = context.switchToHttp().getRequest<Request>();
    const rawToken: string | string[] | undefined =
      request.headers[TURNSTILE_HEADER];
    const token: string | undefined = Array.isArray(rawToken)
      ? rawToken[0]
      : rawToken;

    if (!token || token.length > MAX_TOKEN_LENGTH) {
      throw new ForbiddenException('Captcha is required');
    }

    const verdict: boolean | null = await this.verify(
      secret,
      token,
      resolveClientIp(request),
    );

    if (verdict === null) {
      return true;
    }

    if (!verdict) {
      throw new ForbiddenException('Captcha is invalid');
    }

    return true;
  }

  /**
   * true — токен действителен, false — нет, null — проверить не удалось.
   */
  private async verify(
    secret: string,
    token: string,
    remoteIp: string,
  ): Promise<boolean | null> {
    const body: URLSearchParams = new URLSearchParams({
      secret,
      response: token,
      remoteip: remoteIp,
    });

    try {
      const response: Response = await fetch(VERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });

      if (!response.ok) {
        this.logger.warn(`Turnstile verification HTTP ${response.status}`);

        return null;
      }

      const result: unknown = await response.json();

      return (
        result !== null &&
        typeof result === 'object' &&
        (result as { success?: unknown }).success === true
      );
    } catch (error) {
      this.logger.warn(
        `Turnstile verification failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }
}
