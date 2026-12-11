import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AiService } from '../ai/ai.service';
import { EmbeddingsService } from '../embeddings/embeddings.service';
import { Role } from '../users/enums/role.enum';
import { VectorStorageService } from '../vector-storage/vector-storage.service';

import { ChatCache } from './chat-cache';
import { ChatFlow } from './chat-flow';
import { ChatIdentity, getChatOwnerKey } from './types/chat-identity';
import { ChatLog } from './chat-log.entity';
import { ChatLogService } from './chat-log.service';
import { ChatSessions } from './chat-sessions';
import { ContextService } from './context.service';
import { LanguageService } from './language/language.service';
import { LeakGuardService } from './leak-guard.service';
import { LiveDataService } from './live-data.service';
import { PromptService } from '../prompts/prompt.service';
import { ChatHistoryItemDto } from './dto/chat-history-item.dto';
import { Lang } from './locales/lang';

const MAX_HISTORY_LIMIT = 100;

/** Сколько сообщений в сутки разрешено одному человеку. */
const DEFAULT_DAILY_LIMIT = 50;

/** Настройка лимита сообщений на человека в сутки. */
const MESSAGE_LIMIT_ENV = 'CHAT_MESSAGES_PER_DAY';

/** Старое имя настройки: игнорируется. */
const LEGACY_MESSAGE_LIMIT_ENV = 'CHAT_DAILY_LIMIT';

/**
 * Порог релевантности, ниже которого поиск продолжается на другом языке.
 *
 * Если по языку пользователя нашлось только слабо подходящие фрагменты,
 * лучше отдать документ на языке по умолчанию, чем ответить «нет информации».
 */
const DEFAULT_LANG_FALLBACK_MIN_SCORE = 0.3;

/**
 * Порог релевантности фрагмента: ниже него фрагмент не идёт в контекст.
 *
 * Ноль по умолчанию: порог подбирается по eval-набору, а не на глаз.
 */
const DEFAULT_MIN_CHUNK_SCORE = 0;

/**
 * Оркестрирует ответы чат-ассистента: определяет язык, классифицирует запрос,
 * выбирает актуальные данные приложения или RAG-поиск, учитывает историю
 * диалога и проверяет ответ на утечку системного промпта.
 *
 * Сам поток обработки запроса живёт в ChatFlow: этот класс держит
 * состояние диалогов и отдаёт наружу публичные операции чата.
 */
@Injectable()
export class ChatService {
  private readonly logger: Logger = new Logger(ChatService.name);

  private readonly sessions: ChatSessions = new ChatSessions();

  private readonly cache: ChatCache;

  private readonly flow: ChatFlow;

  constructor(
    private readonly embeddingsService: EmbeddingsService,
    private readonly vectorStorageService: VectorStorageService,
    private readonly aiService: AiService,
    private readonly promptService: PromptService,
    private readonly liveDataService: LiveDataService,
    private readonly contextService: ContextService,
    private readonly chatLogService: ChatLogService,
    private readonly languageService: LanguageService,
    private readonly leakGuardService: LeakGuardService,
    private readonly configService: ConfigService,
  ) {
    this.cache = new ChatCache(this.embeddingsService);

    this.flow = new ChatFlow({
      logger: this.logger,
      cache: this.cache,
      sessions: this.sessions,
      languageService: this.languageService,
      chatLogService: this.chatLogService,
      aiService: this.aiService,
      promptService: this.promptService,
      contextService: this.contextService,
      liveDataService: this.liveDataService,
      vectorStorageService: this.vectorStorageService,
      leakGuardService: this.leakGuardService,
      minChunkScore: this.readNumber('CHAT_MIN_SCORE', DEFAULT_MIN_CHUNK_SCORE),
      langFallbackMinScore: this.readNumber(
        'CHAT_LANG_FALLBACK_MIN_SCORE',
        DEFAULT_LANG_FALLBACK_MIN_SCORE,
      ),
      dailyLimit: this.readNumber(MESSAGE_LIMIT_ENV, DEFAULT_DAILY_LIMIT),
    });

    // Старое имя настройки (CHAT_DAILY_LIMIT, 100 вызовов модели) больше
    // не читается: оно могло остаться в окружении сервера и молча
    // перебить новый лимит. Если оно задано, об этом стоит знать.
    if (this.configService.get(LEGACY_MESSAGE_LIMIT_ENV) !== undefined) {
      this.logger.warn(
        `${LEGACY_MESSAGE_LIMIT_ENV} is ignored, use ${MESSAGE_LIMIT_ENV}`,
      );
    }
  }

  /**
   * Читает числовую настройку из конфигурации.
   *
   * Настройки читаются через ConfigService, а не из process.env на уровне
   * модуля: process.env в момент импорта ещё не содержит .env, и локально
   * значения молча игнорировались.
   */
  private readNumber(key: string, fallback: number): number {
    const raw: unknown = this.configService.get(key);

    if (raw === undefined || raw === null || raw === '') {
      return fallback;
    }

    const value: number = Number(raw);

    return Number.isFinite(value) ? value : fallback;
  }

  async generateResponse(
    request: string,
    userId: number,
    userRole: Role,
  ): Promise<string> {
    return this.flow.respond(request, {
      kind: 'user',
      userId,
      role: userRole,
    });
  }

  /** Обрабатывает запрос чата с изолированной идентичностью пользователя или гостя. */
  async generateResponseForIdentity(
    request: string,
    identity: ChatIdentity,
    explicitLang?: Lang,
    clientIp?: string,
  ): Promise<string> {
    return this.flow.respond(request, identity, explicitLang, clientIp);
  }

  /** Очищает только память процесса для зарегистрированного пользователя. */
  clearHistory(userId: number): void {
    this.clearHistoryByOwnerKey(`user:${userId}`);
  }

  clearHistoryForIdentity(identity: ChatIdentity): void {
    this.clearHistoryByOwnerKey(getChatOwnerKey(identity));
  }

  private clearHistoryByOwnerKey(ownerKey: string): void {
    this.sessions.clear(ownerKey);
    this.languageService.clearSessionLang(ownerKey);
  }

  async clearStoredHistory(userId: number): Promise<void> {
    this.clearHistory(userId);
    await this.chatLogService.deleteByUserId(userId);
  }

  async clearStoredHistoryForIdentity(identity: ChatIdentity): Promise<void> {
    this.clearHistoryForIdentity(identity);

    if (identity.kind === 'user') {
      await this.chatLogService.deleteByUserId(identity.userId);
    } else {
      await this.chatLogService.deleteByGuestSessionId(identity.guestSessionId);
    }
  }

  async getHistory(
    userId: number,
    limit: number,
  ): Promise<ChatHistoryItemDto[]> {
    return this.getHistoryForIdentity(
      { kind: 'user', userId, role: Role.CUSTOMER },
      limit,
    );
  }

  async getHistoryForIdentity(
    identity: ChatIdentity,
    limit: number,
  ): Promise<ChatHistoryItemDto[]> {
    const safeLimit = Math.min(Math.max(limit, 1), MAX_HISTORY_LIMIT);
    const logs: ChatLog[] =
      identity.kind === 'user'
        ? await this.chatLogService.findRecent(identity.userId, safeLimit)
        : await this.chatLogService.findRecentByGuestSessionId(
            identity.guestSessionId,
            safeLimit,
          );

    return logs.map((log: ChatLog): ChatHistoryItemDto => ({
      id: log.id,
      createdAt: log.createdAt,
      question: log.question,
      answer: log.answer,
      kind: log.kind,
    }));
  }
}
