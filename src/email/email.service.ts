import { Injectable, Logger } from '@nestjs/common';
import { User } from '../users/user.entity';
import { MailerService } from '@nestjs-modules/mailer';
import { ConfirmationCodesService } from '../confirmation-codes/confirmation-codes.service';
import { ConfigService } from '@nestjs/config';
import { consumeAll } from '../security/budgets';

/**
 * Отправляет электронные письма, используемые прикладными сценариями, в частности для подтверждения регистрации.
 */
@Injectable()
export class EmailService {
  constructor(
    private readonly mailerService: MailerService,
    private readonly confirmationCodesService: ConfirmationCodesService,
    private readonly configService: ConfigService,
  ) {}

  private readonly logger: Logger = new Logger(EmailService.name);

  /**
   * Отправляет письмо с новым кодом подтверждения.
   *
   * Возвращает false, если письмо не ушло из-за лимита. Код при этом
   * не создаётся: иначе старая ссылка из уже отправленного письма
   * перестала бы работать, а новой человек не получил бы.
   */
  async sendConfirmationEmail(user: User): Promise<boolean> {
    if (!this.consumeSendBudget(user.email)) {
      return false;
    }

    const codeValue: string =
      await this.confirmationCodesService.generateConfirmationCode(user);

    await this.deliver(user.email, codeValue);

    return true;
  }

  /**
   * Повторно отправляет уже выданный код (тот же, что в прошлом письме).
   *
   * Возвращает false, если письмо не ушло из-за лимита.
   */
  async resendConfirmationEmail(
    user: User,
    codeValue: string,
  ): Promise<boolean> {
    if (!this.consumeSendBudget(user.email)) {
      return false;
    }

    await this.deliver(user.email, codeValue);

    return true;
  }

  /**
   * Лимиты отправки:
   *  - на адрес получателя — от засыпания письмами конкретного человека;
   *  - на весь сервис в час — от потери репутации домена у почтового
   *    провайдера. Этот лимит не зависит от того, кто отправляет,
   *    поэтому его не обойти сменой адреса или cookie.
   *
   * Превышение не раскрывается клиенту: ответ регистрации тот же.
   */
  private consumeSendBudget(email: string): boolean {
    const allowed: boolean = consumeAll([
      ['emailGlobalHourly'],
      ['emailRecipientDaily', email.trim().toLowerCase()],
    ]);

    if (!allowed) {
      this.logger.warn('Confirmation email skipped: send limit reached');
    }

    return allowed;
  }

  private async deliver(email: string, codeValue: string): Promise<void> {
    const link: string = this.buildConfirmationLink(codeValue);

    await this.mailerService.sendMail({
      to: email,
      subject: 'Confirm your registration',
      text: `To confirm your registration click the link - ${link}`,
    });
  }

  /**
   * Ссылка для подтверждения регистрации ведёт на фронт, а не на API:
   * код читает страница авторизации из query-параметра `confirm`.
   *
   * PUBLIC_URL — публичный адрес фронта (например, https://fooddelsys.de).
   * Без него берётся SERVER_HOST, но в проде это адрес самого API,
   * где SPA не отдаётся, и письмо приводит на пустую страницу.
   */
  private buildConfirmationLink(codeValue: string): string {
    const nodeEnv: string = this.configService.get('NODE_ENV') ?? 'development';
    const publicUrl: string | undefined = this.configService.get('PUBLIC_URL');

    const base: string = publicUrl
      ? publicUrl.replace(/\/+$/, '')
      : this.buildFallbackBase(nodeEnv);

    return `${base}/?confirm=${encodeURIComponent(codeValue)}`;
  }

  private buildFallbackBase(nodeEnv: string): string {
    const host: string = this.configService.getOrThrow('SERVER_HOST');
    const port: string = this.configService.getOrThrow('SERVER_PORT');

    if (nodeEnv === 'production') {
      return `https://${host}`;
    }

    return `http://${host}:${port}`;
  }
}
