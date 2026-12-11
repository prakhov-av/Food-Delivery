import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import {
  ipBucket,
  resolveAccountTracker,
  resolveClientIp,
  resolveIpTracker,
  resolveThrottleTracker,
} from './client-ip';
import { createGuestToken } from './server-tokens';

describe('client-ip', (): void => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };

  beforeEach((): void => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.TRUSTED_PROXY_SECRET = 'proxy-secret';
    delete process.env.GUEST_SESSION_SECRET;
  });

  afterEach((): void => {
    process.env = { ...ORIGINAL_ENV };
  });

  const request = (headers: Record<string, string>, ip?: string): Request =>
    ({
      headers,
      ip,
      socket: { remoteAddress: '10.0.0.1' },
    }) as unknown as Request;

  const signedJwt = (email: string, secret = 'test-access-secret'): string =>
    jwt.sign({ email }, secret, { expiresIn: '15m' });

  const unsignedJwt = (email: string): string => {
    const payload: string = Buffer.from(JSON.stringify({ email })).toString(
      'base64url',
    );

    return `header.${payload}.signature`;
  };

  describe('resolveClientIp', (): void => {
    it('should trust the frontend proxy when the secret matches', (): void => {
      const ip: string = resolveClientIp(
        request({
          'x-client-ip': '203.0.113.10',
          'x-proxy-secret': 'proxy-secret',
          'cf-connecting-ip': '172.71.172.187',
        }),
      );

      expect(ip).toBe('203.0.113.10');
    });

    it('should ignore X-Client-IP without the proxy secret', (): void => {
      const ip: string = resolveClientIp(
        request({
          'x-client-ip': '198.51.100.1',
          'cf-connecting-ip': '203.0.113.7',
        }),
      );

      expect(ip).toBe('203.0.113.7');
    });

    it('should ignore X-Client-IP with a wrong proxy secret', (): void => {
      const ip: string = resolveClientIp(
        request({
          'x-client-ip': '198.51.100.1',
          'x-proxy-secret': 'guess',
          'cf-connecting-ip': '203.0.113.7',
        }),
      );

      expect(ip).toBe('203.0.113.7');
    });

    /**
     * Переходный режим на время выкладки: секрет ещё не задан в API.
     * Поведение старое — X-Client-IP принимается.
     */
    it('should keep the old behaviour while the secret is not configured', (): void => {
      delete process.env.TRUSTED_PROXY_SECRET;

      const ip: string = resolveClientIp(
        request({
          'x-client-ip': '203.0.113.10',
          'cf-connecting-ip': '172.71.172.187',
        }),
      );

      expect(ip).toBe('203.0.113.10');
    });

    it('should prefer the DigitalOcean header over Cloudflare', (): void => {
      const ip: string = resolveClientIp(
        request({
          'do-connecting-ip': '203.0.113.20',
          'cf-connecting-ip': '162.158.110.33',
        }),
      );

      expect(ip).toBe('203.0.113.20');
    });

    it('should still prefer the trusted frontend proxy', (): void => {
      const ip: string = resolveClientIp(
        request({
          'x-client-ip': '203.0.113.30',
          'x-proxy-secret': process.env.TRUSTED_PROXY_SECRET ?? '',
          'do-connecting-ip': '10.0.0.5',
        }),
      );

      expect(ip).toBe('203.0.113.30');
    });

    it('should fall back to the Cloudflare header', (): void => {
      const ip: string = resolveClientIp(
        request({ 'cf-connecting-ip': '172.71.172.187' }),
      );

      expect(ip).toBe('172.71.172.187');
    });

    it('should ignore a header value that is not an address', (): void => {
      const ip: string = resolveClientIp(
        request({ 'cf-connecting-ip': 'deadbeef' }, '192.0.2.5'),
      );

      expect(ip).toBe('192.0.2.5');
    });

    it('should fall back to the socket address', (): void => {
      const ip: string = resolveClientIp(request({}));

      expect(ip).toBe('10.0.0.1');
    });
  });

  describe('ipBucket', (): void => {
    it('should keep an IPv4 address as is', (): void => {
      expect(ipBucket('203.0.113.10')).toBe('203.0.113.10');
    });

    it('should reduce an IPv4-mapped IPv6 address to IPv4', (): void => {
      expect(ipBucket('::ffff:203.0.113.10')).toBe('203.0.113.10');
    });

    /** Внутри одной /64 у атакующего 2^64 адресов: все они — один ключ. */
    it('should put every address of one /64 into one bucket', (): void => {
      expect(ipBucket('2001:db8:1:2::1')).toBe(
        ipBucket('2001:db8:1:2:ffff:1:2:3'),
      );
      expect(ipBucket('2001:db8:1:2::1')).toBe('2001:0db8:0001:0002::/64');
    });

    it('should keep different /64 networks apart', (): void => {
      expect(ipBucket('2001:db8:1:2::1')).not.toBe(ipBucket('2001:db8:1:3::1'));
    });

    it('should expand the shortened forms the same way', (): void => {
      expect(ipBucket('2001:DB8:0:0::1')).toBe(
        ipBucket('2001:0db8:0000:0000:1::'),
      );
    });
  });

  describe('resolveThrottleTracker', (): void => {
    it('should count a logged-in user by their account', (): void => {
      const tracker: string = resolveThrottleTracker(
        request({ cookie: `access-token=${signedJwt('user@test.com')}` }),
      );

      expect(tracker.startsWith('user:')).toBe(true);
      expect(tracker).not.toContain('user@test.com');
    });

    /** Самодельный JWT с чужой почтой не даёт новой идентичности. */
    it('should count a forged token by address', (): void => {
      const forged: string = resolveThrottleTracker(
        request({
          cookie: `access-token=${unsignedJwt('any@test.com')}`,
          'cf-connecting-ip': '203.0.113.7',
        }),
      );
      const wrongKey: string = resolveThrottleTracker(
        request({
          cookie: `access-token=${signedJwt('any@test.com', 'attacker')}`,
          'cf-connecting-ip': '203.0.113.7',
        }),
      );

      expect(forged).toBe('ip:203.0.113.7');
      expect(wrongKey).toBe('ip:203.0.113.7');
    });

    it('should count a guest by their signed session', (): void => {
      const token: string = createGuestToken();
      const tracker: string = resolveThrottleTracker(
        request({ cookie: `guest-session=${encodeURIComponent(token)}` }),
      );

      expect(tracker.startsWith('guest:')).toBe(true);
      expect(tracker).not.toContain(token);
    });

    /** Случайная строка в cookie — это не сессия, а анонимный клиент. */
    it('should count an unsigned guest cookie by address', (): void => {
      const tracker: string = resolveThrottleTracker(
        request({
          cookie: 'guest-session=made-up-token',
          'cf-connecting-ip': '203.0.113.7',
        }),
      );

      expect(tracker).toBe('ip:203.0.113.7');
    });

    /** Cookie fd_device ставит JavaScript — клиент. Она больше не ключ. */
    it('should ignore the device cookie', (): void => {
      const tracker: string = resolveThrottleTracker(
        request({
          cookie: 'fd_device=device-1',
          'cf-connecting-ip': '203.0.113.7',
        }),
      );

      expect(tracker).toBe('ip:203.0.113.7');
    });

    it('should give the same tracker for the same guest session', (): void => {
      const token: string = createGuestToken();
      const cookie: string = `guest-session=${encodeURIComponent(token)}`;

      expect(resolveThrottleTracker(request({ cookie }))).toBe(
        resolveThrottleTracker(request({ cookie })),
      );
    });
  });

  describe('resolveIpTracker', (): void => {
    it('should always count by address', (): void => {
      const tracker: string = resolveIpTracker(
        request({ cookie: 'guest-session=secret-token' }),
      );

      expect(tracker).toBe('ip:10.0.0.1');
    });

    it('should count IPv6 by /64', (): void => {
      const tracker: string = resolveIpTracker(
        request({ 'cf-connecting-ip': '2001:db8:1:2::abcd' }),
      );

      expect(tracker).toBe('ip:2001:0db8:0001:0002::/64');
    });
  });

  describe('resolveAccountTracker', (): void => {
    it('should count by the account from the request body', (): void => {
      const req: Request = {
        headers: {},
        body: { email: 'User@Test.com' },
      } as unknown as Request;

      const tracker: string = resolveAccountTracker(req);

      expect(tracker.startsWith('account:')).toBe(true);
      expect(tracker).not.toContain('user@test.com');
    });

    it('should fall back to the address without an email', (): void => {
      const req: Request = {
        headers: {},
        body: {},
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      expect(resolveAccountTracker(req)).toBe('ip:10.0.0.1');
    });
  });
});
