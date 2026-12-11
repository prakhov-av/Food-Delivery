import { Logger } from '@nestjs/common';

import { AiService } from '../ai/ai.service';
import { DocumentType } from '../ingestion/enums/document-type.enum';
import { LeakGuardService } from './leak-guard.service';
import { LanguageService } from './language/language.service';
import { ChatBranch } from './enums/chat-branch.enum';
import { ChatCache, CachedAnswer } from './chat-cache';
import { ChatClassification } from './types/chat-classification';
import { ChatExecutor } from './chat-executor';
import {
  ChatIdentity,
  ChatOwner,
  getChatOwnerKey,
} from './types/chat-identity';
import { ChatKnowledge } from './chat-knowledge';
import { ChatLiveAnswers } from './chat-live-answers';
import { ChatLogKind } from './enums/chat-log-kind.enum';
import { ChatLogService } from './chat-log.service';
import { ChatMessage } from './types/chat-message';
import { ChatRequestContext } from './types/chat-request-context';
import { ChatSessions, MAX_HISTORY_MESSAGES } from './chat-sessions';
import { ContextService } from './context.service';
import { LiveDataService } from './live-data.service';
import { LocalePack } from './locales/locale-pack';
import { LOCALE_PACKS } from './locales/locale-packs';
import { Lang } from './locales/lang';
import { PromptService } from '../prompts/prompt.service';
import { Role } from '../users/enums/role.enum';
import { VectorStorageService } from '../vector-storage/vector-storage.service';
import { parseClassification } from './chat-classification';
import {
  cannedAnswer,
  isFollowUp,
  isInjectionAttempt,
  matchLiveClassification,
  shouldPrefetchEmbedding,
} from './chat-detection';

/** Зависимости потока обработки запроса. */
interface ChatFlowDeps {
  /** Журнал: сообщения пишутся от имени ассистента. */
  readonly logger: Logger;
  /** Кэши классификации, эмбеддингов и готовых ответов. */
  readonly cache: ChatCache;
  /** Диалоги, которые живут в памяти процесса. */
  readonly sessions: ChatSessions;
  readonly languageService: LanguageService;
  readonly chatLogService: ChatLogService;
  readonly aiService: AiService;
  readonly promptService: PromptService;
  readonly contextService: ContextService;
  readonly liveDataService: LiveDataService;
  readonly vectorStorageService: VectorStorageService;
  readonly leakGuardService: LeakGuardService;
  /** Порог релевантности фрагмента. */
  readonly minChunkScore: number;
  /** Порог, ниже которого поиск повторяется на другом языке. */
  readonly langFallbackMinScore: number;
  /** Сколько сообщений в сутки разрешено одной идентичности. */
  readonly dailyLimit: number;
}

/**
 * Обработка одного запроса чат-ассистента.
 *
 * Поток определяет язык, отсекает инъекции, распознаёт запросы про заказы
 * без модели и, если нужно, уходит в базу знаний. Ответ всегда попадает
 * в историю диалога и в журнал.
 */
export class ChatFlow {
  public readonly logger: Logger;

  private readonly executor: ChatExecutor;

  private readonly knowledge: ChatKnowledge;

  private readonly live: ChatLiveAnswers;

  constructor(private readonly deps: ChatFlowDeps) {
    this.logger = deps.logger;

    this.executor = new ChatExecutor({
      logger: deps.logger,
      sessions: deps.sessions,
      chatLogService: deps.chatLogService,
      aiService: deps.aiService,
      leakGuardService: deps.leakGuardService,
      dailyLimit: deps.dailyLimit,
    });

    this.knowledge = new ChatKnowledge(
      this.executor,
      deps.cache,
      deps.vectorStorageService,
      deps.contextService,
      deps.promptService,
      deps.minChunkScore,
      deps.langFallbackMinScore,
    );

    this.live = new ChatLiveAnswers(
      this.executor,
      deps.liveDataService,
      deps.promptService,
      deps.sessions,
    );
  }

  /**
   * Отвечает на запрос пользователя или гостя.
   */
  async respond(
    request: string,
    identity: ChatIdentity,
    explicitLang?: Lang,
    clientIp?: string,
  ): Promise<string> {
    const userRole: Role = identity.role;
    const ownerKey: string = getChatOwnerKey(identity);
    const owner: ChatOwner =
      identity.kind === 'user'
        ? { userId: identity.userId }
        : { guestSessionId: identity.guestSessionId };
    const identityLabel: string =
      identity.kind === 'user' ? `userId=${identity.userId}` : 'guest=true';
    const chatHistory: ChatMessage[] = await this.getChatHistory(
      ownerKey,
      owner,
    );

    // Язык определяется один раз на входе и дальше едет вместе с запросом.
    const lang: Lang = this.deps.languageService.resolve(
      explicitLang,
      request,
      ownerKey,
    );
    const pack: LocalePack = LOCALE_PACKS[lang];

    const ctx: ChatRequestContext = {
      lang,
      branch: ChatBranch.NO_KNOWLEDGE,
      llmCalls: 0,
      startedAt: Date.now(),
      limitChecked: false,
      owner,
      ownerKey,
      isGuest: identity.kind === 'guest',
      clientIp,
      userRole,
      request,
      pack,
    };

    // Лимит сообщений на человека проверяется первым: каждое сообщение
    // тратит лимит, как бы на него ни отвечали дальше.
    const overLimit: string | undefined =
      await this.executor.messageLimitAnswer(ctx);

    if (overLimit !== undefined) {
      return this.executor.finish(ctx, {
        answer: overLimit,
        kind: ChatLogKind.NO_ANSWER,
        documentType: DocumentType.SYSTEM,
      });
    }

    if (isInjectionAttempt(request)) {
      ctx.branch = ChatBranch.INJECTION;
      this.logger.warn(`Prompt injection pattern in request: ${identityLabel}`);

      return this.executor.finish(ctx, {
        answer: pack.promptLeakAnswer,
        kind: ChatLogKind.BLOCKED,
        documentType: DocumentType.SYSTEM,
      });
    }

    const canned: string | undefined = cannedAnswer(request, pack);

    if (canned !== undefined) {
      ctx.branch = ChatBranch.CANNED;

      return this.executor.finish(ctx, {
        answer: canned,
        kind: ChatLogKind.KNOWLEDGE,
        documentType: DocumentType.SYSTEM,
      });
    }

    const fastLiveMatch = matchLiveClassification(
      request,
      this.deps.sessions.lastOrderId(ownerKey),
    );

    if (fastLiveMatch !== undefined) {
      // Вопрос про заказы распознан без модели: данные из БД уже готовы
      // и подписаны на языке пользователя.
      return this.live.answer(
        ctx,
        fastLiveMatch.classification,
        identity,
        chatHistory,
        fastLiveMatch.useTemplate,
      );
    }

    // Ответы из базы знаний не зависят от состояния заказов: одинаковый
    // вопрос получает одинаковый ответ. Вопрос, который не уточняет
    // предыдущую реплику, кэшируется даже при наличии истории: ответ всё
    // равно одинаковый, а экономия — два запроса к модели.
    const cacheable: boolean = !isFollowUp(request, chatHistory);
    const answerCacheKey: string | undefined = cacheable
      ? this.deps.cache.answerCacheKey(userRole, request, lang)
      : undefined;

    if (answerCacheKey !== undefined) {
      const cachedAnswer: CachedAnswer | undefined =
        this.deps.cache.readAnswer(answerCacheKey);

      if (cachedAnswer !== undefined) {
        ctx.branch = ChatBranch.RAG;

        return this.executor.finish(ctx, {
          answer: cachedAnswer.answer,
          kind: ChatLogKind.KNOWLEDGE,
          documentType: cachedAnswer.documentType,
        });
      }
    }

    const lastOrderId: number | undefined =
      this.deps.sessions.lastOrderId(ownerKey);

    // Предохранители расходов на модель: проверяются перед первым её
    // вызовом. Шаблонные ответы модель не вызывают и их не тратят.
    const limited: string | undefined =
      await this.executor.dailyLimitAnswer(ctx);

    if (limited !== undefined) {
      ctx.branch = ChatBranch.NO_KNOWLEDGE;

      return this.executor.finish(ctx, {
        answer: limited,
        kind: ChatLogKind.NO_ANSWER,
        documentType: DocumentType.SYSTEM,
      });
    }

    const classification = await this.classifyRequest(
      ctx,
      chatHistory,
      lastOrderId,
      identityLabel,
    );

    if (classification.raw === undefined) {
      return this.executor.finish(ctx, {
        answer: pack.unavailableAnswer,
        kind: ChatLogKind.NO_ANSWER,
        documentType: DocumentType.SYSTEM,
      });
    }

    const parsed: ChatClassification = this.classify(classification.raw);

    if (parsed.liveDataRequired) {
      return this.live.answer(ctx, parsed, identity, chatHistory, false);
    }

    return this.knowledge.answer(
      ctx,
      parsed,
      chatHistory,
      identityLabel,
      answerCacheKey,
      classification.prefetchedEmbedding,
    );
  }

  /**
   * Спрашивает у модели, о чём запрос.
   *
   * Ответ классификатора кэшируется: одинаковые вопросы не должны
   * оплачиваться вторым вызовом модели.
   */
  private async classifyRequest(
    ctx: ChatRequestContext,
    chatHistory: ChatMessage[],
    lastOrderId: number | undefined,
    identityLabel: string,
  ): Promise<{
    raw: string | undefined;
    prefetchedEmbedding: Promise<number[]> | undefined;
  }> {
    const classifierPrompt: string = this.deps.promptService
      .buildPromptForDocumentType(ctx.lang)
      .withUserRole(ctx.userRole)
      .withChatHistory(chatHistory)
      .withLastOrder(lastOrderId)
      .withQuestion(ctx.request)
      .build();

    const classificationKey: string = this.deps.cache.classificationCacheKey(
      ctx.userRole,
      ctx.request,
      chatHistory,
      lastOrderId,
      ctx.lang,
    );
    const cachedClassification: string | undefined =
      this.deps.cache.readClassification(classificationKey);
    const prefetchedEmbedding: Promise<number[]> | undefined =
      cachedClassification === undefined &&
      shouldPrefetchEmbedding(ctx.request, chatHistory)
        ? this.deps.cache.embedQuery(ctx.request)
        : undefined;

    if (cachedClassification !== undefined) {
      return { raw: cachedClassification, prefetchedEmbedding };
    }

    this.logger.debug(
      `AI classification request started: ${identityLabel}, lang=${ctx.lang}, provider=configured, promptLength=${classifierPrompt.length}`,
    );

    const raw: string | undefined = await this.executor.callModel(
      ctx,
      classifierPrompt,
      {
        classification: true,
      },
    );

    if (raw === undefined) {
      return { raw: undefined, prefetchedEmbedding };
    }

    this.deps.cache.rememberClassification(classificationKey, raw);

    return { raw, prefetchedEmbedding };
  }

  /**
   * Если модель вернула что-то неразбираемое, не роняем запрос:
   * отвечаем как на общий вопрос по системе, без live-данных.
   */
  private classify(value: string): ChatClassification {
    try {
      return parseClassification(value);
    } catch {
      this.logger.warn(
        'AI classification failed; falling back to SYSTEM classification',
      );

      return {
        documentType: DocumentType.SYSTEM,
        liveDataRequired: false,
        resource: undefined,
        resourceId: undefined,
      };
    }
  }

  /**
   * История диалога: из памяти процесса, а при первом обращении — из журнала.
   */
  private async getChatHistory(
    ownerKey: string,
    owner: ChatOwner,
  ): Promise<ChatMessage[]> {
    let history = this.deps.sessions.history(ownerKey);

    if (history === undefined) {
      history =
        owner.userId !== undefined
          ? await this.deps.chatLogService.getWindow(
              owner.userId,
              MAX_HISTORY_MESSAGES,
            )
          : await this.deps.chatLogService.getWindowByGuestSessionId(
              owner.guestSessionId,
              MAX_HISTORY_MESSAGES,
            );

      this.deps.sessions.setHistory(ownerKey, [...history]);
    }

    return history.slice(-MAX_HISTORY_MESSAGES);
  }
}
