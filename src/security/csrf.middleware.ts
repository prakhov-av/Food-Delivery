import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

const normalize = (origin: string): string => origin.trim().replace(/\/+$/, '');

/**
 * Минимальная CSRF-защита для cookie-аутентификации (SameSite=None).
 * Запросы, меняющие состояние, принимаются только с разрешённого Origin.
 * CORS_ORIGINS: адреса фронта через запятую, например
 * http://localhost:5173,https://my-front.ondigitalocean.app
 * CSRF_ALLOW_NO_ORIGIN=true: пропускать запросы без заголовка Origin
 * (Postman, curl, supertest). Только для dev и тестов, в проде не включать.
 */
/**
 * Проверяет защитные признаки запросов, изменяющих состояние, чтобы снизить риск CSRF при cookie-аутентификации.
 */
@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  private readonly allowedOrigins: Set<string> = new Set(
    (process.env.CORS_ORIGINS ?? '').split(',').map(normalize).filter(Boolean),
  );

  private readonly allowNoOrigin: boolean =
    process.env.CSRF_ALLOW_NO_ORIGIN === 'true';

  use(request: Request, _response: Response, next: NextFunction): void {
    // GET, HEAD и OPTIONS не меняют состояние
    if (SAFE_METHODS.includes(request.method)) {
      next();

      return;
    }

    /**
     * Запрос с того же сайта браузер отмечает признаком
     * `Sec-Fetch-Site: same-origin`. Этот заголовок ставит сам браузер,
     * из JavaScript подделать его нельзя, поэтому такой запрос считаем своим.
     * Именно так работают запросы фронта через same-origin проксирование на /api.
     *
     * Проверка идёт до списка Origin, потому что браузер шлёт `Origin`
     * и для same-origin POST — из-за этого старая ветка «тот же сайт,
     * но без Origin» срабатывала только на запросах вообще без Origin
     * и на деле не работала. Список доменов в CORS_ORIGINS тогда был
     * единственным, что решало, пустит ли backend запрос: смена домена
     * без правки переменной окружения роняла весь гостевой режим.
     */
    const fetchSite: string | undefined = request.headers['sec-fetch-site'];

    if (fetchSite === 'same-origin') {
      next();

      return;
    }

    const origin: string | undefined = request.headers.origin;

    if (!origin) {
      if (this.allowNoOrigin) {
        next();

        return;
      }

      throw new ForbiddenException('Origin header is required');
    }

    /**
     * Запрос с чужого сайта (`Sec-Fetch-Site: cross-site` или `same-site`):
     * пропускаем только если домен есть в списке.
     */
    if (!this.allowedOrigins.has(normalize(origin))) {
      throw new ForbiddenException('Invalid request origin');
    }

    next();
  }
}
