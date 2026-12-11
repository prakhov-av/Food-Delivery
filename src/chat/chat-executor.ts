import { Logger } from '@nestjs/common';

import { AiService } from '../ai/ai.service';
import { ChatLogKind } from './enums/chat-log-kind.enum';
import { ChatLogService } from './chat-log.service';
import { ChatFlowHost } from './chat-flow.host';
import { ChatSessions } from './chat-sessions';
import { ChatRequestContext, FinishParams } from './types/chat-request-context';
import { LeakGuardService } from './leak-guard.service';
import { LocalePack } from './locales/locale-pack';
import { BudgetName, consumeAll } from '../security/budgets';
import { ipBucket } from '../security/client-ip';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Зависимости общих операций ответа. */
export interface ChatExecutorDeps {
  /** Журнал: сообщения пишутся от имени ассистента. */
  readonly logger: Logger;
  /** Диалоги, которые живут в памяти процесса. */
  readonly sessions: ChatSessions;
  readonly chatLogService: ChatLogService;
  readonly aiService: AiService;
  readonly leakGuardService: LeakGuardService;
  /** Сколько сообщений в сутки разрешено одной идентичности. */
  readonly dailyLimit: number;
}

/**
 * Общие операции ответа чат-ассистента.
 *
 * Их используют все ветки ответа: защищённый вызов модели, проверка
 * дневного лимита, защита от утечки промпта и запись ответа в историю
 * и журнал.
 */
export class ChatExecutor implements ChatFlowHost {
  public readonly logger: Logger;

  constructor(private readonly deps: ChatExecutorDeps) {
    this.logger = deps.logger;
  }

  /**
   * Суточный лимит сообщений одного человека (CHAT_MESSAGES_PER_DAY, 50).
   *
   * Считается каждое сообщение, а не только те, что дошли до модели:
   * шаблонные ответы, ответы из кэша и отклонённые инъекции тоже
   * тратят лимит. Проверяется на входе, до любой обработки.
   *
   * Два счётчика:
   *  - по журналу чата — переживает рестарт приложения;
   *  - в памяти — не сбрасывается удалением истории (DELETE /chat/history),
   *    не пропускает параллельные запросы и для гостей считается ещё и по
   *    адресу: новая гостевая сессия не даёт новых 50 сообщений.
   */
  async messageLimitAnswer(
    ctx: ChatRequestContext,
  ): Promise<string | undefined> {
    if (this.deps.dailyLimit > 0) {
      const since: Date = new Date(Date.now() - DAY_MS);

      const count: number | undefined = await this.safely(
        'Daily limit check',
        () => this.deps.chatLogService.countSince(ctx.owner, since),
      );

      // Сбой проверки не должен блокировать чат: неизвестный счётчик
      // трактуется как «лимит не исчерпан». Это безопасно, потому что ниже
      // работает счётчик в памяти, который от базы не зависит.
      if (count !== undefined && count >= this.deps.dailyLimit) {
        return ctx.pack.dailyLimitAnswer;
      }
    }

    const personal: Array<readonly [BudgetName, string?]> = [
      ['chatOwnerDaily', ctx.ownerKey],
    ];

    if (ctx.isGuest) {
      personal.push(['chatGuestIpDaily', ipBucket(ctx.clientIp ?? 'unknown')]);
    }

    if (!consumeAll(personal)) {
      this.logger.warn('Chat message limit reached');

      return ctx.pack.dailyLimitAnswer;
    }

    return undefined;
  }

  /**
   * Предохранители расходов на модель: на весь сервис и на всех гостей.
   *
   * Проверяются перед первым вызовом модели в запросе. Их нельзя обойти
   * никакой сменой идентичности. Когда они исчерпаны, пользователь видит
   * «сервис временно недоступен», а не «ваш лимит исчерпан»: это не его
   * лимит.
   */
  dailyLimitAnswer(ctx: ChatRequestContext): Promise<string | undefined> {
    // Проверка нужна один раз на запрос: запрос может дойти до модели и по
    // пути классификатора, и по пути живых данных.
    if (ctx.limitChecked) {
      return Promise.resolve(undefined);
    }

    ctx.limitChecked = true;

    const shared: Array<readonly [BudgetName, string?]> = [['chatGlobalDaily']];

    if (ctx.isGuest) {
      shared.push(['chatGuestGlobalDaily']);
    }

    if (!consumeAll(shared)) {
      this.logger.warn('Chat budget exhausted: shared');

      return Promise.resolve(ctx.pack.unavailableAnswer);
    }

    return Promise.resolve(undefined);
  }

  /**
   * Выполняет внешний вызов, не роняя запрос.
   *
   * Сбой провайдера (лимит, таймаут, недоступность базы) не должен
   * выглядеть как поломка приложения: пользователь получает внятный ответ.
   */
  async safely<T>(
    label: string,
    job: () => Promise<T>,
  ): Promise<T | undefined> {
    try {
      return await job();
    } catch (error) {
      this.logger.error(
        `${label} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );

      return undefined;
    }
  }

  /**
   * Вызов модели с учётом счётчика вызовов.
   */
  async callModel(
    ctx: ChatRequestContext,
    prompt: string,
    options?: { classification?: boolean },
  ): Promise<string | undefined> {
    ctx.llmCalls += 1;

    return this.safely('AI generation', () =>
      this.deps.aiService.generateResponse(prompt, options),
    );
  }

  /**
   * Проверяет ответ на утечку системного промпта.
   */
  protectPrompt(
    answer: string,
    pack: LocalePack,
  ): { answer: string; blocked: boolean } {
    if (this.deps.leakGuardService.isLeaking(answer)) {
      this.logger.warn(
        'Assistant answer repeated the system instructions and was replaced',
      );

      return { answer: pack.promptLeakAnswer, blocked: true };
    }

    return { answer, blocked: false };
  }

  /**
   * Записывает ответ в историю и журнал.
   *
   * Ошибка записи в журнал не должна ронять ответ: он уже готов, и
   * пользователь не должен получать 500 из-за недоступной базы.
   */
  async finish(ctx: ChatRequestContext, params: FinishParams): Promise<string> {
    this.deps.sessions.addMessage(ctx.ownerKey, ctx.request, params.answer);

    this.logger.log(
      `chat branch=${ctx.branch} lang=${ctx.lang} llmCalls=${ctx.llmCalls} ` +
        `durationMs=${Date.now() - ctx.startedAt}`,
    );

    return this.deps.chatLogService
      .record({
        ...ctx.owner,
        userRole: ctx.userRole,
        question: ctx.request,
        // Ответы по живым данным устаревают и содержат данные заказов: не храним.
        answer: params.kind === ChatLogKind.LIVE ? null : params.answer,
        kind: params.kind,
        documentType: params.documentType,
        chunksFound: params.chunksFound ?? null,
      })
      .then((): string => params.answer)
      .catch((error: unknown): string => {
        this.logger.error(
          `Failed to record chat log: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );

        return params.answer;
      });
  }
}
