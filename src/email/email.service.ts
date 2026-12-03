import { Injectable } from '@nestjs/common';
import { User } from '../users/user.entity';
import { MailerService } from '@nestjs-modules/mailer';
import { ConfirmationCodesService } from '../confirmation-codes/confirmation-codes.service';
import { ConfigService } from '@nestjs/config';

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

  /**
   * Выполняет соответствующую операцию прикладного сценария с использованием зависимостей компонента.
   */
  async sendConfirmationEmail(user: User): Promise<void> {
    const codeValue: string =
      await this.confirmationCodesService.generateConfirmationCode(user);

    const link: string = this.buildConfirmationLink(codeValue);

    await this.mailerService.sendMail({
      to: user.email,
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
