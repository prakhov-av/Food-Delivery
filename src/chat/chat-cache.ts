import { EmbeddingsService } from '../embeddings/embeddings.service';
import { DocumentType } from '../ingestion/enums/document-type.enum';
import { Role } from '../users/enums/role.enum';
import { isFollowUp } from './chat-detection';
import { ChatMessage } from './types/chat-message';
import { Lang } from './locales/lang';

const CLASSIFIER_CACHE_TTL_MS = 10 * 60 * 1000;
const CLASSIFIER_CACHE_LIMIT = 500;
const EMBEDDING_CACHE_LIMIT = 200;

/** Сколько живёт кэш готового ответа. */
const ANSWER_CACHE_TTL_MS = 5 * 60 * 1000;

/** Сколько ответов помещается в кэш. */
const ANSWER_CACHE_LIMIT = 200;

/** Классификация запроса, сохранённая до истечения срока. */
interface CachedClassification {
  raw: string;
  expiresAt: number;
}

/** Готовый ответ, сохранённый до истечения срока. */
export interface CachedAnswer {
  answer: string;
  documentType: DocumentType;
  expiresAt: number;
}

/**
 * Кэши чат-ассистента.
 *
 * Кэши живут в памяти процесса: классификация запроса, эмбеддинги и
 * готовые ответы из базы знаний. Каждый кэш ограничен по размеру и по
 * времени жизни, иначе процесс разрастался бы вместе с числом гостей.
 */
export class ChatCache {
  private readonly classificationCache: Map<string, CachedClassification> =
    new Map();

  private readonly embeddingCache: Map<string, Promise<number[]>> = new Map();

  private readonly answerCache: Map<string, CachedAnswer> = new Map();

  constructor(private readonly embeddingsService: EmbeddingsService) {}

  /**
   * Эмбеддинг запроса.
   *
   * Один и тот же вопрос приходит много раз: эмбеддинг считается один раз
   * и переиспользуется, пока запрос не вытеснит его из кэша.
   */
  embedQuery(text: string): Promise<number[]> {
    const cached: Promise<number[]> | undefined = this.embeddingCache.get(text);

    if (cached) {
      return cached;
    }

    const pending: Promise<number[]> = this.embeddingsService
      .generateEmbeddings([text])
      .then((vectors: number[][]): number[] => vectors[0]);

    this.embeddingCache.set(text, pending);

    if (this.embeddingCache.size > EMBEDDING_CACHE_LIMIT) {
      for (const oldest of this.embeddingCache.keys()) {
        this.embeddingCache.delete(oldest);

        break;
      }
    }

    pending.catch((): void => {
      this.embeddingCache.delete(text);
    });

    return pending;
  }

  /**
   * Ключ кэша классификации.
   */
  classificationCacheKey(
    userRole: Role,
    request: string,
    history: ChatMessage[],
    lastOrderId: number | undefined,
    lang: Lang,
  ): string {
    // История попадает в ключ только для уточняющих реплик: для обычного
    // вопроса история меняла ключ, и кэш почти никогда не попадал.
    const tail: string = isFollowUp(request, history)
      ? history
          .slice(-2)
          .map((message: ChatMessage): string => message.userRequest)
          .join('|')
      : '';

    return `${userRole}|${lang}|${lastOrderId ?? ''}|${tail}|${request}`;
  }

  readClassification(key: string): string | undefined {
    const hit: CachedClassification | undefined =
      this.classificationCache.get(key);

    if (!hit) {
      return undefined;
    }

    if (hit.expiresAt <= Date.now()) {
      this.classificationCache.delete(key);
      return undefined;
    }

    return hit.raw;
  }

  rememberClassification(key: string, raw: string): void {
    if (!raw.includes('"documentType"')) {
      return;
    }

    this.classificationCache.set(key, {
      raw,
      expiresAt: Date.now() + CLASSIFIER_CACHE_TTL_MS,
    });

    if (this.classificationCache.size > CLASSIFIER_CACHE_LIMIT) {
      for (const oldest of this.classificationCache.keys()) {
        this.classificationCache.delete(oldest);

        break;
      }
    }
  }

  /**
   * Ключ кэша готовых ответов.
   *
   * Кэшируются только ответы из базы знаний: они не зависят от состояния
   * заказов и одинаковы для всех гостей с тем же вопросом.
   */
  answerCacheKey(userRole: Role, request: string, lang: Lang): string {
    const normalized: string = request
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

    return `${lang}|${userRole}|${normalized}`;
  }

  readAnswer(key: string): CachedAnswer | undefined {
    const hit: CachedAnswer | undefined = this.answerCache.get(key);

    if (!hit) {
      return undefined;
    }

    if (hit.expiresAt <= Date.now()) {
      this.answerCache.delete(key);
      return undefined;
    }

    return hit;
  }

  rememberAnswer(
    key: string,
    answer: string,
    documentType: DocumentType,
  ): void {
    this.answerCache.set(key, {
      answer,
      documentType,
      expiresAt: Date.now() + ANSWER_CACHE_TTL_MS,
    });

    if (this.answerCache.size > ANSWER_CACHE_LIMIT) {
      for (const oldest of this.answerCache.keys()) {
        this.answerCache.delete(oldest);

        break;
      }
    }
  }
}
