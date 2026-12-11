import { Test, TestingModule } from '@nestjs/testing';
import { MailerService } from '@nestjs-modules/mailer';
import { ConfigService } from '@nestjs/config';

import { EmailService } from './email.service';
import { ConfirmationCodesService } from '../confirmation-codes/confirmation-codes.service';
import { User } from '../users/user.entity';

describe('EmailService', () => {
  let service: EmailService;

  const mockMailerService = {
    sendMail: jest.fn(),
  };

  const mockConfirmationCodesService = {
    generateConfirmationCode: jest.fn(),
  };

  const mockConfigService = {
    getOrThrow: jest.fn(),
    get: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailService,
        {
          provide: MailerService,
          useValue: mockMailerService,
        },
        {
          provide: ConfirmationCodesService,
          useValue: mockConfirmationCodesService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<EmailService>(EmailService);

    mockConfirmationCodesService.generateConfirmationCode.mockResolvedValue(
      'test-code',
    );

    mockConfigService.getOrThrow.mockImplementation((key: string) => {
      switch (key) {
        case 'SERVER_HOST':
          return 'localhost';
        case 'SERVER_PORT':
          return '3000';
        default:
          throw new Error(`Missing configuration key: ${key}`);
      }
    });

    mockConfigService.get.mockImplementation((key: string) => {
      switch (key) {
        case 'NODE_ENV':
          return 'test';
        case 'PUBLIC_URL':
          return undefined;
        default:
          return 'test';
      }
    });

    mockMailerService.sendMail.mockResolvedValue(undefined);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should generate confirmation code', async () => {
    const user = {
      email: 'test@test.com',
    } as User;

    await service.sendConfirmationEmail(user);

    expect(
      mockConfirmationCodesService.generateConfirmationCode,
    ).toHaveBeenCalledTimes(1);

    expect(
      mockConfirmationCodesService.generateConfirmationCode,
    ).toHaveBeenCalledWith(user);
  });

  it('should send email to correct recipient', async () => {
    const user = {
      email: 'test@test.com',
    } as User;

    await service.sendConfirmationEmail(user);

    expect(mockMailerService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'test@test.com',
        subject: 'Confirm your registration',
      }),
    );
  });

  it('should send confirmation link containing generated code', async () => {
    const user = {
      email: 'test@test.com',
    } as User;

    await service.sendConfirmationEmail(user);

    expect(mockMailerService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(
          'http://localhost:3000/?confirm=test-code',
        ),
      }),
    );
  });

  it('should build the confirmation link on the public frontend address', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      switch (key) {
        case 'NODE_ENV':
          return 'production';
        case 'PUBLIC_URL':
          return 'https://fooddelsys.de/';
        default:
          return 'test';
      }
    });

    const user = {
      email: 'test@test.com',
    } as User;

    await service.sendConfirmationEmail(user);

    expect(mockMailerService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(
          'https://fooddelsys.de/?confirm=test-code',
        ),
      }),
    );
  });

  describe('лимиты отправки', () => {
    const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...ORIGINAL_ENV };
    });

    const user = (email: string): User => {
      const result = new User();
      result.id = 1;
      result.email = email;
      return result;
    };

    /** Засыпать письмами конкретного человека нельзя. */
    it('should stop sending to one recipient after the daily limit', async () => {
      process.env.EMAIL_RECIPIENT_DAILY_LIMIT = '2';

      const sent: boolean[] = [];
      for (let i = 0; i < 3; i += 1) {
        sent.push(await service.sendConfirmationEmail(user('Victim@Test.com')));
      }

      expect(sent).toEqual([true, true, false]);
      expect(mockMailerService.sendMail).toHaveBeenCalledTimes(2);
      // Код без письма не выпускается: старая ссылка остаётся рабочей.
      expect(
        mockConfirmationCodesService.generateConfirmationCode,
      ).toHaveBeenCalledTimes(2);
    });

    /** Предохранитель репутации домена: не обходится сменой получателя. */
    it('should stop sending to anybody after the global hourly limit', async () => {
      process.env.EMAIL_GLOBAL_HOURLY_LIMIT = '3';

      for (let i = 0; i < 5; i += 1) {
        await service.sendConfirmationEmail(user(`user-${i}@test.com`));
      }

      expect(mockMailerService.sendMail).toHaveBeenCalledTimes(3);
    });

    it('should count resends against the same limits', async () => {
      process.env.EMAIL_RECIPIENT_DAILY_LIMIT = '1';

      await service.sendConfirmationEmail(user('a@test.com'));

      await expect(
        service.resendConfirmationEmail(user('a@test.com'), 'code'),
      ).resolves.toBe(false);
      expect(mockMailerService.sendMail).toHaveBeenCalledTimes(1);
    });
  });
});
