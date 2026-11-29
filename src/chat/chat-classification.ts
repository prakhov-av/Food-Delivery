import { DocumentType } from '../ingestion/enums/document-type.enum';
import { ConfigurationException } from '../exceptions/types/configuration.exception';
import { LiveDataResource } from './enums/live-data-resource.enum';
import { ChatClassification } from './types/chat-classification';

/** Длиннее этого переписанный вопрос не принимается. */
const MAX_STANDALONE_QUESTION_LENGTH = 300;

/** Ответ модели в том виде, в каком его прислали. */
interface RawClassification {
  documentType: unknown;
  liveDataRequired: unknown;
  resource?: unknown;
  resourceId?: unknown;
  standaloneQuestion?: unknown;
}

/** Вырезает JSON-объект из ответа модели (блок ```json и текст вокруг). */
const extractJson = (value: string): string => {
  const start: number = value.indexOf('{');
  const end: number = value.lastIndexOf('}');

  return start !== -1 && end > start ? value.slice(start, end + 1) : value;
};

/**
 * Текст для сообщения об ошибке.
 *
 * Значение приходит от модели и может оказаться чем угодно, поэтому
 * показываем его без предположений о структуре.
 */
const describeValue = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }

  if (value === undefined) {
    return 'undefined';
  }

  return JSON.stringify(value);
};

/**
 * Разбирает ответ модели в объект.
 *
 * Модель отвечает свободным текстом, поэтому ответ приходится проверять:
 * несоответствие формата не должно ронять запрос, но и молча принимать
 * мусор нельзя — из него собрается неверный маршрут ответа.
 */
const parseRawClassification = (value: string): RawClassification => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(extractJson(value));
  } catch {
    throw new ConfigurationException(
      'Invalid chat classification returned by AI',
    );
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('documentType' in parsed) ||
    !('liveDataRequired' in parsed)
  ) {
    throw new ConfigurationException(
      'Invalid chat classification returned by AI',
    );
  }

  return parsed;
};

/** Тип документа, по которому искать ответ. */
const normalizeDocumentType = (value: unknown): DocumentType => {
  if (typeof value !== 'string') {
    throw new ConfigurationException('Invalid document type returned by AI');
  }

  const normalized: string = value.trim().toUpperCase();

  if (!Object.values(DocumentType).includes(normalized as DocumentType)) {
    throw new ConfigurationException('Invalid document type returned by AI');
  }

  return normalized as DocumentType;
};

/** Ресурс живых данных, о котором спрашивает пользователь. */
const normalizeResource = (value: unknown): LiveDataResource => {
  if (
    typeof value !== 'string' ||
    !Object.values(LiveDataResource).includes(value as LiveDataResource)
  ) {
    throw new ConfigurationException(
      `Invalid live data resource returned by AI: ${describeValue(value)}`,
    );
  }

  return value as LiveDataResource;
};

/** Идентификатор ресурса живых данных. */
const normalizeResourceId = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ConfigurationException(
      `Invalid live data resourceId returned by AI: ${describeValue(value)}`,
    );
  }

  return value;
};

/**
 * Переписанный вопрос.
 *
 * Переписанный вопрос необязателен: любое отклонение от формата
 * игнорируется, поиск тогда идёт по исходному вопросу.
 */
const normalizeStandaloneQuestion = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed: string = value.trim();

  if (trimmed.length === 0 || trimmed.length > MAX_STANDALONE_QUESTION_LENGTH) {
    return undefined;
  }

  return trimmed;
};

/**
 * Разбирает ответ классификатора.
 */
export const parseClassification = (value: string): ChatClassification => {
  const raw: RawClassification = parseRawClassification(value);
  const documentType: DocumentType = normalizeDocumentType(raw.documentType);

  if (typeof raw.liveDataRequired !== 'boolean') {
    throw new ConfigurationException('Invalid liveDataRequired returned by AI');
  }

  const resource: LiveDataResource | undefined =
    raw.resource === undefined ? undefined : normalizeResource(raw.resource);

  const resourceId: number | undefined =
    raw.resourceId === undefined
      ? undefined
      : normalizeResourceId(raw.resourceId);

  if (resourceId !== undefined && resource === undefined) {
    throw new ConfigurationException(
      'resourceId requires a resource in chat classification',
    );
  }

  if (raw.liveDataRequired && resource === undefined) {
    throw new ConfigurationException(
      'Live data classification requires a resource',
    );
  }

  if (
    !raw.liveDataRequired &&
    (resource !== undefined || resourceId !== undefined)
  ) {
    throw new ConfigurationException(
      'resource and resourceId require liveDataRequired=true',
    );
  }

  if (
    resource === LiveDataResource.ORDER &&
    documentType !== DocumentType.ORDER
  ) {
    throw new ConfigurationException(
      'ORDER live data resource requires ORDER document type',
    );
  }

  return {
    documentType,
    liveDataRequired: raw.liveDataRequired,
    resource,
    resourceId,
    standaloneQuestion: normalizeStandaloneQuestion(raw.standaloneQuestion),
  };
};
