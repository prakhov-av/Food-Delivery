import { ChatLogKind } from './enums/chat-log-kind.enum';
import { ChatBranch } from './enums/chat-branch.enum';
import { ChatFlowHost } from './chat-flow.host';
import { ChatSessions } from './chat-sessions';
import { LiveDataService } from './live-data.service';
import { PromptService } from '../prompts/prompt.service';
import { ChatClassification } from './types/chat-classification';
import { ChatIdentity } from './types/chat-identity';
import { ChatMessage } from './types/chat-message';
import { ChatRequestContext } from './types/chat-request-context';

/**
 * Ответ по актуальным данным заказа.
 *
 * Ветка живых данных: заказ вытаскивается из базы, его данные уже
 * подписаны на языке пользователя. Иногда ответом служит готовый блок
 * заказа, а иногда данные уходят модели, чтобы она сформулировала ответ
 * на конкретный вопрос.
 */
export class ChatLiveAnswers {
  constructor(
    private readonly host: ChatFlowHost,
    private readonly liveDataService: LiveDataService,
    private readonly promptService: PromptService,
    private readonly sessions: ChatSessions,
  ) {}

  /**
   * Отвечает по данным заказа.
   */
  async answer(
    ctx: ChatRequestContext,
    classification: ChatClassification,
    identity: ChatIdentity,
    chatHistory: ChatMessage[],
    useTemplate: boolean,
  ): Promise<string> {
    const userRole = ctx.userRole;
    const pack = ctx.pack;
    const identityLabel: string =
      identity.kind === 'user' ? `userId=${identity.userId}` : 'guest=true';

    const liveData = await this.host.safely('Live data request', () =>
      identity.kind === 'user'
        ? this.liveDataService.getLiveData(
            classification,
            identity.userId,
            identity.role,
            ctx.lang,
          )
        : this.liveDataService.getLiveData(
            classification,
            identity,
            undefined,
            ctx.lang,
          ),
    );

    if (liveData === undefined) {
      ctx.branch = ChatBranch.LIVE_LLM;

      return this.host.finish(ctx, {
        answer: pack.unavailableAnswer,
        kind: ChatLogKind.NO_ANSWER,
        documentType: classification.documentType,
      });
    }

    if (liveData.orderId !== undefined) {
      this.sessions.rememberOrderId(ctx.ownerKey, liveData.orderId);
    } else {
      this.sessions.forgetOrderId(ctx.ownerKey);
    }

    if (useTemplate) {
      // Данные уже собраны и подписаны на языке пользователя.
      // Формировать текст через модель незачем: это лишний вызов LLM.
      ctx.branch = ChatBranch.LIVE_TEMPLATE;

      this.host.logger.debug(
        `AI chat request skipped: ${identityLabel}, mode=live-data-template, lang=${ctx.lang}`,
      );

      return this.host.finish(ctx, {
        answer: liveData.context,
        kind: ChatLogKind.LIVE,
        documentType: classification.documentType,
      });
    }

    ctx.branch = ChatBranch.LIVE_LLM;

    // Ответ формулирует модель, поэтому дневной лимит проверяется здесь.
    const limited: string | undefined = await this.host.dailyLimitAnswer(ctx);

    if (limited !== undefined) {
      return this.host.finish(ctx, {
        answer: limited,
        kind: ChatLogKind.NO_ANSWER,
        documentType: classification.documentType,
      });
    }

    const prompt: string = this.promptService
      .buildPromptForChat(ctx.lang)
      .withUserRole(userRole)
      .withContext([liveData.context])
      .withChatHistory(chatHistory)
      .withQuestion(ctx.request)
      .build();

    this.host.logger.debug(
      `AI chat request started: ${identityLabel}, mode=live-data, lang=${ctx.lang}, promptLength=${prompt.length}`,
    );

    const rawAnswer: string | undefined = await this.host.callModel(
      ctx,
      prompt,
    );

    if (rawAnswer === undefined) {
      return this.host.finish(ctx, {
        answer: pack.unavailableAnswer,
        kind: ChatLogKind.NO_ANSWER,
        documentType: classification.documentType,
      });
    }

    const protectedAnswer = this.host.protectPrompt(rawAnswer, pack);

    return this.host.finish(ctx, {
      answer: protectedAnswer.answer,
      kind: protectedAnswer.blocked ? ChatLogKind.BLOCKED : ChatLogKind.LIVE,
      documentType: classification.documentType,
    });
  }
}
