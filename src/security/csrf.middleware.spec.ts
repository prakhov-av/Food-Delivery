import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CsrfMiddleware } from './csrf.middleware';

describe('CsrfMiddleware', (): void => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };
  const response = {} as Response;

  // Переменные читаются в полях класса при создании экземпляра,
  // поэтому достаточно выставить env перед `new`.
  const create = (env: Record<string, string | undefined>): CsrfMiddleware => {
    process.env = { ...ORIGINAL_ENV, ...env };

    return new CsrfMiddleware();
  };

  const req = (method: string, origin?: string): Request =>
    ({ method, headers: origin ? { origin } : {} }) as unknown as Request;

  const reqWithFetchSite = (method: string, fetchSite: string): Request =>
    ({
      method,
      headers: { 'sec-fetch-site': fetchSite },
    }) as unknown as Request;

  const reqWithHeaders = (
    method: string,
    headers: Record<string, string>,
  ): Request => ({ method, headers }) as unknown as Request;

  afterEach((): void => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('should pass safe methods without origin', (): void => {
    const mw = create({ CORS_ORIGINS: 'http://localhost:5173' });
    const next = jest.fn();

    mw.use(req('GET'), response, next);

    expect(next).toHaveBeenCalled();
  });

  it('should pass a state-changing request from an allowed origin', (): void => {
    const mw = create({ CORS_ORIGINS: 'http://localhost:5173/' });
    const next = jest.fn();

    mw.use(req('POST', 'http://localhost:5173'), response, next);

    expect(next).toHaveBeenCalled();
  });

  it('should reject a foreign origin', (): void => {
    const mw = create({ CORS_ORIGINS: 'http://localhost:5173' });

    expect(() =>
      mw.use(req('POST', 'https://evil.example'), response, jest.fn()),
    ).toThrow(ForbiddenException);
  });

  it('should reject a missing origin by default', (): void => {
    const mw = create({
      CORS_ORIGINS: 'http://localhost:5173',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });

    expect(() => mw.use(req('DELETE'), response, jest.fn())).toThrow(
      ForbiddenException,
    );
  });

  it('should reject everything when CORS_ORIGINS is empty', (): void => {
    const mw = create({ CORS_ORIGINS: '', CSRF_ALLOW_NO_ORIGIN: undefined });

    expect(() =>
      mw.use(req('POST', 'http://localhost:5173'), response, jest.fn()),
    ).toThrow(ForbiddenException);
  });

  it('should allow a missing origin when CSRF_ALLOW_NO_ORIGIN=true', (): void => {
    const mw = create({
      CORS_ORIGINS: 'http://localhost:5173',
      CSRF_ALLOW_NO_ORIGIN: 'true',
    });
    const next = jest.fn();

    mw.use(req('POST'), response, next);

    expect(next).toHaveBeenCalled();
  });

  it('should pass a same-origin request without the origin header', (): void => {
    const mw = create({
      CORS_ORIGINS: 'http://localhost:5173',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });
    const next = jest.fn();

    mw.use(reqWithFetchSite('POST', 'same-origin'), response, next);

    expect(next).toHaveBeenCalled();
  });

  it('should reject a cross-site request without the origin header', (): void => {
    const mw = create({
      CORS_ORIGINS: 'http://localhost:5173',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });

    expect(() =>
      mw.use(reqWithFetchSite('POST', 'cross-site'), response, jest.fn()),
    ).toThrow(ForbiddenException);
  });

  /**
   * Браузер шлёт `Origin` и для same-origin запросов, поэтому раньше
   * ветка «тот же сайт» срабатывала только на запросах вообще без Origin.
   * Список доменов оказывался единственным источником правды, и смена
   * домена без правки CORS_ORIGINS роняла гостевой режим.
   */
  it('should pass a same-origin request whose origin is not in the allow-list', (): void => {
    const mw = create({
      CORS_ORIGINS: 'https://fds-frontend-app-v4kqn.ondigitalocean.app',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });
    const next = jest.fn();

    mw.use(
      reqWithHeaders('POST', {
        origin: 'https://fooddelsys.de',
        'sec-fetch-site': 'same-origin',
      }),
      response,
      next,
    );

    expect(next).toHaveBeenCalled();
  });

  it('should pass a same-origin request even when the allow-list is empty', (): void => {
    const mw = create({ CORS_ORIGINS: '', CSRF_ALLOW_NO_ORIGIN: undefined });
    const next = jest.fn();

    mw.use(
      reqWithHeaders('POST', {
        origin: 'https://fooddelsys.de',
        'sec-fetch-site': 'same-origin',
      }),
      response,
      next,
    );

    expect(next).toHaveBeenCalled();
  });

  it('should reject a cross-site request whose origin is not in the allow-list', (): void => {
    const mw = create({
      CORS_ORIGINS: 'https://fooddelsys.de',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });

    expect(() =>
      mw.use(
        reqWithHeaders('POST', {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        }),
        response,
        jest.fn(),
      ),
    ).toThrow(ForbiddenException);
  });

  /**
   * Поддомен нашего домена — это другой origin: браузер помечает такой
   * запрос как `same-site`, а не `same-origin`, и подделать признак из
   * JavaScript нельзя. Поэтому такие запросы проверяются по списку.
   */
  it('should reject a same-site request whose origin is not in the allow-list', (): void => {
    const mw = create({
      CORS_ORIGINS: 'https://fooddelsys.de',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });

    expect(() =>
      mw.use(
        reqWithHeaders('POST', {
          origin: 'https://evil.fooddelsys.de',
          'sec-fetch-site': 'same-site',
        }),
        response,
        jest.fn(),
      ),
    ).toThrow(ForbiddenException);
  });

  it('should pass an allowed origin regardless of the fetch-site value', (): void => {
    const mw = create({
      CORS_ORIGINS: 'http://localhost:5173',
      CSRF_ALLOW_NO_ORIGIN: undefined,
    });
    const next = jest.fn();

    mw.use(
      reqWithHeaders('POST', {
        origin: 'http://localhost:5173',
        'sec-fetch-site': 'cross-site',
      }),
      response,
      next,
    );

    expect(next).toHaveBeenCalled();
  });
});
