import { Logger } from '@nestjs/common';

import { LocalePack } from './locales/locale-pack';
import { ChatRequestContext, FinishParams } from './types/chat-request-context';

/**
 * Общие операции чат-ассистента, доступные веткам ответа.
 *
 * Ветки ответа (живые данные, база знаний) не могут работать в
 * одиночку: им нужен защищённый вызов модели, дневной лимит и запись
 * ответа в журнал. Эти операции предоставляет поток обработки запроса.
 */
export interface ChatFlowHost {
  /** Журнал потока: сообщения пишутся от имени ассистента. */
  readonly logger: Logger;

  /**
   * Выполняет внешний вызов, не роняя запрос.
   */
  safely<T>(label: string, job: () => Promise<T>): Promise<T | undefined>;

  /**
   * Вызов модели с учётом счётчика вызовов.
   */
  callModel(
    ctx: ChatRequestContext,
    prompt: string,
    options?: { classification?: boolean },
  ): Promise<string | undefined>;

  /**
   * Записывает ответ в историю и журнал.
   */
  finish(ctx: ChatRequestContext, params: FinishParams): Promise<string>;

  /**
   * Проверяет предохранители расходов на модель перед её вызовом.
   */
  dailyLimitAnswer(ctx: ChatRequestContext): Promise<string | undefined>;

  /**
   * Проверяет ответ на утечку системного промпта.
   */
  protectPrompt(
    answer: string,
    pack: LocalePack,
  ): { answer: string; blocked: boolean };
}
