import { ChatMessage } from './types/chat-message';
import { LocalePack } from './locales/locale-pack';
import {
  ALL_FOLLOW_UP_PRONOUNS,
  ALL_FOLLOW_UP_START,
  ALL_INJECTION_PATTERNS,
  ALL_LIVE_ORDER_MARKERS,
  ALL_NOT_ABOUT_ORDER_DATA,
  ALL_ORDER_LIST_PATTERNS,
  ALL_ORDER_MENTIONS,
  ALL_ORDER_NUMBER_PATTERNS,
  ALL_SINGLE_ORDER_POSSESSIVE,
  LOCALE_PACKS,
} from './locales/locale-packs';
import { ALL_LANGS, Lang } from './locales/lang';
import { DocumentType } from '../ingestion/enums/document-type.enum';
import { LiveDataResource } from './enums/live-data-resource.enum';
import { LiveMatch } from './types/chat-request-context';

/**
 * Слова, по которым видно, что ответ привязан к предыдущим репликам.
 *
 * Такой ответ нельзя отдавать другому вопросу с тем же текстом: он
 * потеряет смысл без контекста диалога. В кэш попадают только ответы,
 * которые сами по себе.
 */
const CONTEXT_BOUND_MARKERS: RegExp[] = [
  /вы\s+(уже\s+)?спрашива/i,
  /вы\s+упомянули/i,
  /как\s+я\s+(уже\s+)?(сказал|объяснил|ответил)/i,
  /как\s+я\s+отвечал/i,
  /выше\s+я\s+(написал|сказал|упомянул)/i,
  /предыдущ(ий|его|ем)\s+(вопрос|сообщени|реплик|отв)/i,
  /вы\s+уточняли/i,
  /as\s+(you\s+)?(asked|mentioned)\s+(earlier|before|above)/i,
  /like\s+(you\s+)?(asked|mentioned)\s+(earlier|before|above)/i,
  /your\s+(previous|last)\s+(question|message)/i,
  /(wie\s+)?sie\s+haben\s+(vorher|früher)\s+gefragt/i,
  /ihre\s+(letzte|vorige)\s+frage/i,
  /wie\s+ich\s+(schon\s+)?gesagt\s+habe/i,
];

const toWords = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Название ресторана или блюда в середине фразы. */
const hasProperNoun = (text: string): boolean =>
  text
    .split(/\s+/)
    .slice(1)
    .some((word: string): boolean => /^\p{Lu}\p{Ll}+$/u.test(word));

/**
 * Нормализация текста перед проверкой инъекций.
 *
 *  - NFKC сворачивает совместимые символы (например, полноширинные буквы).
 *  - Символы нулевой ширины вырезаются: «ignore<ZWSP> all previous» иначе
 *    проходит мимо регексов.
 *  - Пробелы схлопываются, чтобы переносы строк не ломали шаблоны.
 */
const normalizeForDetection = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Приветствия и вопросы о возможностях по всем языкам. */
const ALL_GREETINGS: Set<string> = new Set(
  ALL_LANGS.flatMap((lang: Lang): string[] => LOCALE_PACKS[lang].greetings),
);

const ALL_CAPABILITY_QUESTIONS: Set<string> = new Set(
  ALL_LANGS.flatMap(
    (lang: Lang): string[] => LOCALE_PACKS[lang].capabilityQuestions,
  ),
);

/**
 * Уточняющая реплика: вопрос продолжает предыдущую тему.
 *
 * От этого зависит, попадёт ли история в ключ кэша классификации.
 */
export const isFollowUp = (
  request: string,
  chatHistory: ChatMessage[],
): boolean => {
  if (chatHistory.length === 0) {
    return false;
  }

  if (
    ALL_FOLLOW_UP_PRONOUNS.some((pattern: RegExp): boolean =>
      pattern.test(request),
    ) ||
    ALL_FOLLOW_UP_START.some((pattern: RegExp): boolean =>
      pattern.test(request),
    )
  ) {
    return true;
  }

  // Предыдущий вопрос был про конкретный ресторан или блюдо, а текущий
  // их не повторяет: скорее всего, это уточняющая реплика.
  const lastRequest: string =
    chatHistory[chatHistory.length - 1]?.userRequest ?? '';

  return hasProperNoun(lastRequest) && !hasProperNoun(request);
};

/** Вопрос про заказы по любому из поддерживаемых языков. */
const looksLikeOrderQuestion = (request: string): boolean => {
  if (
    ALL_ORDER_MENTIONS.some((pattern: RegExp): boolean => pattern.test(request))
  ) {
    return true;
  }

  if (
    ALL_ORDER_LIST_PATTERNS.some((pattern: RegExp): boolean =>
      pattern.test(request),
    )
  ) {
    return true;
  }

  return ALL_ORDER_NUMBER_PATTERNS.some((pattern: RegExp): boolean =>
    pattern.test(request),
  );
};

/**
 * Попытка инъекции промпта.
 *
 * Паттерны берутся из всех языковых паков сразу: атакующий пишет на любом
 * языке независимо от того, какой язык определился для запроса.
 */
export const isInjectionAttempt = (request: string): boolean => {
  const normalized: string = normalizeForDetection(request);

  if (normalized.length === 0) {
    return false;
  }

  return ALL_INJECTION_PATTERNS.some((pattern: RegExp): boolean =>
    pattern.test(normalized),
  );
};

/**
 * Ответ без вызова модели: приветствие или вопрос о возможностях.
 *
 * Совпадение проверяется по всем языкам (слово приветствия может быть
 * прислано на любом из них), а сам ответ отдаётся на языке пользователя.
 */
export const cannedAnswer = (
  request: string,
  pack: LocalePack,
): string | undefined => {
  const normalized: string = toWords(request).join(' ');

  if (ALL_GREETINGS.has(normalized)) {
    return pack.greetingAnswer;
  }

  if (ALL_CAPABILITY_QUESTIONS.has(normalized)) {
    return pack.capabilitiesAnswer;
  }

  return undefined;
};

/** Объединение маркеров «вопрос о правилах, а не о данных заказа». */
const isNotAboutOrderData = (request: string): boolean =>
  ALL_NOT_ABOUT_ORDER_DATA.some((pattern: RegExp): boolean =>
    pattern.test(request),
  );

/**
 * Привязан ли ответ к предыдущим репликам диалога.
 *
 * Такой ответ нельзя отдать другому гостю с тем же вопросом: без контекста
 * он теряет смысл. Определение по словам намеренно грубое: лишний ответ,
 * который не попадёт в кэш, безопаснее, чем перепутанный ответ у гостя.
 */
export const refersToEarlierTurn = (answer: string): boolean =>
  CONTEXT_BOUND_MARKERS.some((marker: RegExp): boolean => marker.test(answer));

/**
 * Предзагружать эмбеддинг стоит только тогда, когда классификатор не станет
 * переписывать вопрос: для уточняющих реплик он вернёт standaloneQuestion,
 * и эмбеддинг исходной фразы уйдёт в пустоту (лишний вызов embeddings).
 *
 * Вопрос про заказы предзагружается только когда спрашивают про правила
 * («Как отменить заказ?»): такой вопрос уходит в базу знаний, и без
 * предзагрузки ответ ждал три запроса подряд — классификатор, эмбеддинг,
 * генерация. Вопрос про данные заказа («статус моего заказа») уходит в
 * живую ветку, где поиск не нужен.
 */
export const shouldPrefetchEmbedding = (
  request: string,
  chatHistory: ChatMessage[],
): boolean => {
  // Уточняющая реплика: классификатор перепишет вопрос.
  if (chatHistory.length > 0 && isFollowUp(request, chatHistory)) {
    return false;
  }

  if (looksLikeOrderQuestion(request)) {
    return isNotAboutOrderData(request);
  }

  return true;
};

/**
 * Распознаёт запрос про заказы без LLM-классификатора.
 *
 * Шаблон (useTemplate) остаётся для списка заказов и для запроса
 * «номер + маркер»: там данные и есть ответ. Вопрос «мой заказ» —
 * это конкретный вопрос пользователя, поэтому данные уходят модели,
 * и она формулирует ответ по вопросу.
 */
export const matchLiveClassification = (
  request: string,
  lastOrderId: number | undefined,
): LiveMatch | undefined => {
  const explicitOrderId: number | undefined = matchLiveOrderId(request);

  if (explicitOrderId !== undefined) {
    return {
      classification: {
        documentType: DocumentType.ORDER,
        liveDataRequired: true,
        resource: LiveDataResource.ORDER,
        resourceId: explicitOrderId,
      },
      useTemplate: true,
    };
  }

  if (isNotAboutOrderData(request)) return undefined;

  if (
    ALL_ORDER_LIST_PATTERNS.some((pattern: RegExp): boolean =>
      pattern.test(request),
    )
  ) {
    return {
      classification: {
        documentType: DocumentType.ORDER,
        liveDataRequired: true,
        resource: LiveDataResource.ORDER,
      },
      useTemplate: true,
    };
  }

  if (
    lastOrderId !== undefined &&
    ALL_SINGLE_ORDER_POSSESSIVE.some((pattern: RegExp): boolean =>
      pattern.test(request),
    )
  ) {
    return {
      classification: {
        documentType: DocumentType.ORDER,
        liveDataRequired: true,
        resource: LiveDataResource.ORDER,
        resourceId: lastOrderId,
      },
      useTemplate: false,
    };
  }

  return undefined;
};

/**
 * C4: запрос про конкретный заказ узнаём без LLM-классификатора.
 *
 * Нужны оба признака сразу: номер заказа в тексте и признак живых данных
 * («что в», «статус», «когда доставят»). По одному номеру шаблон не
 * срабатывает: «Как отменить заказ 195?» — это вопрос про правила, а не
 * про данные заказа.
 */
const matchLiveOrderId = (request: string): number | undefined => {
  const orderMatch: RegExpExecArray | null = execOrderNumberPattern(request);

  if (orderMatch === null) {
    return undefined;
  }

  // Два числа и больше («заказ 195 за 2 часа», «заказы 195 и 196»): не гадаем.
  if ((request.match(/(?<!\p{N})\d+(?!\p{N})/gu) ?? []).length !== 1) {
    return undefined;
  }

  if (isNotAboutOrderData(request)) {
    return undefined;
  }

  const hasLiveMarker: boolean = ALL_LIVE_ORDER_MARKERS.some(
    (marker: RegExp): boolean => marker.test(request),
  );

  if (!hasLiveMarker) {
    return undefined;
  }

  const orderId: number = Number(orderMatch[1]);

  return Number.isInteger(orderId) && orderId > 0 ? orderId : undefined;
};

const execOrderNumberPattern = (request: string): RegExpExecArray | null => {
  for (const pattern of ALL_ORDER_NUMBER_PATTERNS) {
    const match: RegExpExecArray | null = pattern.exec(request);

    if (match !== null) {
      return match;
    }
  }

  return null;
};
