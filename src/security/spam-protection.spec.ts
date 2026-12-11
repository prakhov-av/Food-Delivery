import {
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import type { Server } from 'http';

import { AuditService } from '../audit/audit.service';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { TokensService } from '../auth/tokens.service';
import { ChatController } from '../chat/chat.controller';
import { ChatService } from '../chat/chat.service';
import { GuestSessionsController } from '../guest-sessions/guest-sessions.controller';
import { GuestSessionsService } from '../guest-sessions/guest-sessions.service';
import { GuestOrdersController } from '../orders/guest-orders.controller';
import { GuestOrdersService } from '../orders/guest-orders.service';
import { UsersController } from '../users/users.controller';
import { UsersService } from '../users/users.service';

import { CsrfMiddleware } from './csrf.middleware';
import { createGuestToken } from './server-tokens';
import { THROTTLE_OPTIONS } from './throttle.config';

/**
 * Тесты защиты от спама: матрица «что умеет атакующий → что его держит».
 *
 * Что здесь настоящее: контроллеры, `@Throttle` на методах,
 * `ThrottlerGuard`, конфигурация счётчиков (`THROTTLE_OPTIONS` — тот же
 * объект, что в `AppModule`), бюджеты, `TurnstileGuard`, `CsrfMiddleware`.
 * Подменены только сервисы, поэтому база не нужна.
 *
 * Проверяется не только код ответа, но и побочный эффект: сколько раз
 * дошло до сервиса (создание сессии, регистрация, вход, ответ чата).
 * Дорого стоит именно это, а не ответ 429.
 *
 * Возможности атакующего:
 *  - менять cookie (guest-session, fd_device, access-token);
 *  - подделывать X-Client-IP;
 *  - перебирать адреса внутри своей IPv6 /64;
 *  - иметь много настоящих адресов (ботнет).
 *
 * Последнее счётчики по адресу не держат — его держат глобальные
 * бюджеты и CAPTCHA. Это тоже проверяется ниже.
 */

const PROXY_SECRET = 'proxy-secret';

const authServiceMock = {
  login: jest.fn(),
  refreshAccessToken: jest.fn(),
  revokeRefreshToken: jest.fn(),
};

const auditServiceMock = {
  record: jest.fn().mockResolvedValue(undefined),
};

const usersServiceMock = {
  register: jest.fn().mockResolvedValue(undefined),
};

const guestSessionsServiceMock = {
  createSession: jest.fn(),
  resolveSession: jest.fn().mockResolvedValue({ id: 1, expiresAt: null }),
  revokeSession: jest.fn().mockResolvedValue(undefined),
  getCookieMaxAge: jest.fn().mockReturnValue(86_400_000),
};

const chatServiceMock = {
  generateResponseForIdentity: jest.fn().mockResolvedValue('ok'),
};

const guestOrdersServiceMock = {
  createDraft: jest.fn().mockResolvedValue({ id: 1 }),
};

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [
        () => ({
          JWT_ACCESS_SECRET: 'test-access-secret',
          JWT_REFRESH_SECRET: 'test-refresh-secret',
        }),
      ],
    }),
    ThrottlerModule.forRoot(THROTTLE_OPTIONS),
  ],
  controllers: [
    AuthController,
    UsersController,
    GuestSessionsController,
    ChatController,
    GuestOrdersController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: AuthService, useValue: authServiceMock },
    { provide: AuditService, useValue: auditServiceMock },
    { provide: TokensService, useClass: TokensService },
    { provide: UsersService, useValue: usersServiceMock },
    { provide: GuestSessionsService, useValue: guestSessionsServiceMock },
    { provide: ChatService, useValue: chatServiceMock },
    { provide: GuestOrdersService, useValue: guestOrdersServiceMock },
  ],
})
class SpamProtectionTestModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(CsrfMiddleware)
      .forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}

describe('Spam protection', (): void => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };
  const ORIGINAL_FETCH: typeof fetch = global.fetch;

  let app: INestApplication;

  const httpServer = (): Server => app.getHttpServer() as Server;

  beforeEach(async (): Promise<void> => {
    jest.clearAllMocks();

    process.env.CSRF_ALLOW_NO_ORIGIN = 'true';
    process.env.CORS_ORIGINS = 'https://fooddelsys.de';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.TRUSTED_PROXY_SECRET = PROXY_SECRET;
    delete process.env.TURNSTILE_SECRET_KEY;

    authServiceMock.login.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      userId: 1,
      role: 'CUSTOMER',
    });
    guestSessionsServiceMock.createSession.mockImplementation(() =>
      Promise.resolve({
        guestSession: { id: 1, expiresAt: null },
        token: createGuestToken(),
      }),
    );

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [SpamProtectionTestModule],
    }).compile();

    app = moduleRef.createNestApplication();

    await app.init();
  });

  afterEach(async (): Promise<void> => {
    if (app) {
      await app.close();
    }

    process.env = { ...ORIGINAL_ENV };
    global.fetch = ORIGINAL_FETCH;
  });

  /** Заголовки запроса, пришедшего через nginx фронта от клиента `ip`. */
  const viaFrontend = (ip: string): Record<string, string> => ({
    'X-Client-IP': ip,
    'X-Proxy-Secret': PROXY_SECRET,
  });

  /** Заголовки запроса, пришедшего напрямую через Cloudflare от `ip`. */
  const viaCloudflare = (ip: string): Record<string, string> => ({
    'CF-Connecting-IP': ip,
  });

  const login = async (
    email: string,
    headers: Record<string, string> = {},
  ): Promise<number> => {
    const response = await request(httpServer())
      .post('/auth/login')
      .set(headers)
      .send({ email, password: 'wrong-password' });

    return response.status;
  };

  const chat = async (
    cookie: string,
    headers: Record<string, string> = {},
  ): Promise<number> => {
    const response = await request(httpServer())
      .post('/chat')
      .set('Cookie', cookie)
      .set(headers)
      .send({ message: 'hello', lang: 'ru' });

    return response.status;
  };

  const createSession = async (
    headers: Record<string, string> = {},
  ): Promise<number> => {
    const response = await request(httpServer())
      .post('/guest-sessions')
      .set(headers)
      .send();

    return response.status;
  };

  const register = async (
    attempt: number,
    headers: Record<string, string> = {},
  ): Promise<number> => {
    const response = await request(httpServer())
      .post('/users/register')
      .set(headers)
      .send({
        name: `User ${attempt}`,
        email: `user-${attempt}@test.com`,
        password: 'password',
      });

    return response.status;
  };

  const repeat = async (
    times: number,
    send: (attempt: number) => Promise<number>,
  ): Promise<number[]> => {
    const statuses: number[] = [];

    for (let attempt = 0; attempt < times; attempt += 1) {
      statuses.push(await send(attempt));
    }

    return statuses;
  };

  /** Адрес клиента, который контроллер чата передал в сервис. */
  const lastChatClientIp = (): unknown => {
    const calls: unknown[][] = chatServiceMock.generateResponseForIdentity.mock
      .calls as unknown[][];

    return calls[0][3];
  };

  const guestCookie = (): string =>
    `guest-session=${encodeURIComponent(createGuestToken())}`;

  describe('адрес клиента: подделка X-Client-IP', (): void => {
    /**
     * Было: 130 запросов с новым X-Client-IP и новой cookie — ни одного 429.
     * Стало: без секрета прокси X-Client-IP игнорируется, самодельная
     * cookie не даёт идентичности — все запросы считаются по адресу.
     */
    it('should count forged addresses and forged cookies as one client', async (): Promise<void> => {
      const statuses: number[] = await repeat(11, (attempt) =>
        chat(`guest-session=forged-${attempt}`, {
          ...viaCloudflare('203.0.113.7'),
          'X-Client-IP': `198.51.100.${attempt}`,
        }),
      );

      expect(statuses.slice(0, 10).every((code) => code === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(chatServiceMock.generateResponseForIdentity).toHaveBeenCalledTimes(
        10,
      );
    });

    it('should let the Cloudflare address win over a forged one', async (): Promise<void> => {
      await chat(guestCookie(), {
        ...viaCloudflare('203.0.113.7'),
        'X-Client-IP': '198.51.100.1',
      });

      const clientIp: unknown = lastChatClientIp();

      expect(clientIp).toBe('203.0.113.7');
    });

    it('should trust the address forwarded by the frontend proxy', async (): Promise<void> => {
      await chat(guestCookie(), viaFrontend('203.0.113.50'));

      const clientIp: unknown = lastChatClientIp();

      expect(clientIp).toBe('203.0.113.50');
    });
  });

  describe('идентичность: ротация cookie', (): void => {
    it('should block the eleventh message from one guest session', async (): Promise<void> => {
      const cookie: string = guestCookie();
      const statuses: number[] = await repeat(11, () =>
        chat(cookie, viaFrontend('203.0.113.10')),
      );

      expect(statuses.slice(0, 10).every((code) => code === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    /**
     * Настоящие (подписанные) сессии с одного адреса: личные счётчики
     * разные, держит счётчик чата по адресу — 30 в минуту.
     */
    it('should hold rotating real sessions by address', async (): Promise<void> => {
      const statuses: number[] = await repeat(31, () =>
        chat(guestCookie(), viaFrontend('203.0.113.11')),
      );

      expect(statuses.slice(0, 30).every((code) => code === 200)).toBe(true);
      expect(statuses[30]).toBe(429);
    });

    it('should not give a new identity for a new device cookie', async (): Promise<void> => {
      const statuses: number[] = await repeat(11, (attempt) =>
        chat(`fd_device=device-${attempt}`, viaFrontend('203.0.113.12')),
      );

      // Без сессии чат отвечает 401, но счётчик по адресу всё равно один.
      expect(statuses[10]).toBe(429);
    });
  });

  describe('гостевые сессии: создание идентичности', (): void => {
    it('should block the eleventh session from one address', async (): Promise<void> => {
      const statuses: number[] = await repeat(11, (attempt) =>
        createSession({
          ...viaFrontend('203.0.113.20'),
          Cookie: `fd_device=device-${attempt}`,
        }),
      );

      expect(statuses.slice(0, 10).every((code) => code === 201)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(guestSessionsServiceMock.createSession).toHaveBeenCalledTimes(10);
    });

    /** Вся /64 — один клиент: перебор адресов внутри неё не помогает. */
    it('should count one IPv6 /64 as one client', async (): Promise<void> => {
      const statuses: number[] = await repeat(11, (attempt) =>
        createSession(viaFrontend(`2001:db8:1:2::${attempt + 1}`)),
      );

      expect(statuses[10]).toBe(429);
    });

    it('should hold a slow stream by the daily budget per address', async (): Promise<void> => {
      process.env.GUEST_SESSION_IP_DAILY_LIMIT = '3';

      const statuses: number[] = await repeat(4, () =>
        createSession(viaFrontend('203.0.113.21')),
      );

      expect(statuses).toEqual([201, 201, 201, 429]);
      expect(guestSessionsServiceMock.createSession).toHaveBeenCalledTimes(3);
    });

    /** Ботнет: у каждого запроса свой настоящий адрес. */
    it('should hold a botnet by the global budget', async (): Promise<void> => {
      process.env.GUEST_SESSION_GLOBAL_MINUTE_LIMIT = '5';

      const statuses: number[] = await repeat(8, (attempt) =>
        createSession(viaFrontend(`198.51.100.${attempt + 1}`)),
      );

      expect(statuses.filter((code) => code === 201)).toHaveLength(5);
      expect(guestSessionsServiceMock.createSession).toHaveBeenCalledTimes(5);
    });
  });

  describe('регистрация: почтовый спам', (): void => {
    it('should block the sixth registration from one address with any cookies', async (): Promise<void> => {
      const statuses: number[] = await repeat(6, (attempt) =>
        register(attempt, {
          ...viaFrontend('203.0.113.30'),
          Cookie: `fd_device=device-${attempt}; guest-session=forged-${attempt}`,
        }),
      );

      expect(statuses.slice(0, 5).every((code) => code === 200)).toBe(true);
      expect(statuses[5]).toBe(429);
      expect(usersServiceMock.register).toHaveBeenCalledTimes(5);
    });

    it('should hold a slow stream by the hourly budget per address', async (): Promise<void> => {
      process.env.REGISTER_IP_HOURLY_LIMIT = '2';

      const statuses: number[] = await repeat(3, (attempt) =>
        register(attempt, viaFrontend('203.0.113.31')),
      );

      expect(statuses).toEqual([200, 200, 429]);
    });
  });

  describe('вход: перебор и спрей паролей', (): void => {
    it('should block the eleventh attempt for one account', async (): Promise<void> => {
      const statuses: number[] = await repeat(11, () =>
        login('victim@test.com', viaFrontend('203.0.113.40')),
      );

      expect(statuses.slice(0, 10).every((code) => code === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    it('should keep the counters of different accounts apart', async (): Promise<void> => {
      await repeat(10, () =>
        login('first@test.com', viaFrontend('203.0.113.41')),
      );

      expect(await login('second@test.com', viaFrontend('203.0.113.42'))).toBe(
        200,
      );
    });

    it('should block the twenty-first attempt from one address', async (): Promise<void> => {
      const statuses: number[] = await repeat(21, (attempt) =>
        login(`user-${attempt}@test.com`, viaFrontend('203.0.113.43')),
      );

      expect(statuses.slice(0, 20).every((code) => code === 200)).toBe(true);
      expect(statuses[20]).toBe(429);
    });

    it('should not let a forged address bypass the account limit', async (): Promise<void> => {
      const statuses: number[] = await repeat(12, (attempt) =>
        login('victim@test.com', { 'X-Client-IP': `203.0.113.${attempt}` }),
      );

      expect(statuses[11]).toBe(429);
    });

    /**
     * Спрей: по одной попытке на много аккаунтов, медленно. Минутные
     * счётчики его не видят, держит бюджет неудачных входов с адреса.
     */
    it('should stop password spraying by failed attempts per address', async (): Promise<void> => {
      process.env.LOGIN_FAILURE_IP_HOURLY_LIMIT = '5';
      authServiceMock.login.mockRejectedValue(
        new UnauthorizedException('Invalid email or password'),
      );

      const statuses: number[] = await repeat(7, (attempt) =>
        login(`target-${attempt}@test.com`, viaFrontend('203.0.113.44')),
      );

      expect(statuses.slice(0, 5).every((code) => code === 401)).toBe(true);
      expect(statuses.slice(5).every((code) => code === 429)).toBe(true);
      // До проверки пароля (bcrypt) дошли только пять попыток.
      expect(authServiceMock.login).toHaveBeenCalledTimes(5);
    });

    it('should not spend the failure budget on successful logins', async (): Promise<void> => {
      process.env.LOGIN_FAILURE_IP_HOURLY_LIMIT = '1';

      const statuses: number[] = await repeat(3, (attempt) =>
        login(`ok-${attempt}@test.com`, viaFrontend('203.0.113.45')),
      );

      expect(statuses).toEqual([200, 200, 200]);
    });
  });

  describe('CAPTCHA Turnstile', (): void => {
    const mockVerify = (success: boolean): jest.Mock => {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success }),
      });

      global.fetch = fetchMock;

      return fetchMock;
    };

    beforeEach((): void => {
      process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    });

    it('should reject session creation without a captcha token', async (): Promise<void> => {
      mockVerify(true);

      expect(await createSession(viaFrontend('203.0.113.60'))).toBe(403);
      expect(guestSessionsServiceMock.createSession).not.toHaveBeenCalled();
    });

    it('should reject an invalid captcha token', async (): Promise<void> => {
      mockVerify(false);

      expect(
        await createSession({
          ...viaFrontend('203.0.113.61'),
          'cf-turnstile-response': 'bad-token',
        }),
      ).toBe(403);
    });

    it('should accept a valid captcha token', async (): Promise<void> => {
      const fetchMock: jest.Mock = mockVerify(true);

      expect(
        await createSession({
          ...viaFrontend('203.0.113.62'),
          'cf-turnstile-response': 'good-token',
        }),
      ).toBe(201);

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = init.body as URLSearchParams;

      expect(body.get('remoteip')).toBe('203.0.113.62');
    });

    it('should protect registration too', async (): Promise<void> => {
      mockVerify(true);

      expect(await register(1, viaFrontend('203.0.113.63'))).toBe(403);
      expect(usersServiceMock.register).not.toHaveBeenCalled();
    });
  });

  describe('CSRF и троттлинг вместе', (): void => {
    it('should reject a foreign origin before the limit is reached', async (): Promise<void> => {
      const response = await request(httpServer())
        .post('/auth/login')
        .set('Origin', 'https://evil.example')
        .send({ email: 'victim@test.com', password: 'wrong-password' });

      expect(response.status).toBe(403);
    });

    it('should pass a same-origin request from the browser', async (): Promise<void> => {
      const response = await request(httpServer())
        .post('/auth/login')
        .set('Sec-Fetch-Site', 'same-origin')
        .send({ email: 'victim@test.com', password: 'wrong-password' });

      expect(response.status).toBe(200);
    });
  });

  describe('заголовки лимитов', (): void => {
    it('should report the limit and the remainder of the counter', async (): Promise<void> => {
      const response = await request(httpServer())
        .post('/auth/login')
        .send({ email: 'victim@test.com', password: 'wrong-password' });

      expect(response.headers['x-ratelimit-limit']).toBe('10');
      expect(response.headers['x-ratelimit-remaining']).toBe('9');
      expect(response.headers['x-ratelimit-limit-ip']).toBe('20');
    });
  });
});
