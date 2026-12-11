import { DocumentType } from '../../ingestion/enums/document-type.enum';
import { Role } from '../../users/enums/role.enum';
import { ChatBranch } from '../enums/chat-branch.enum';
import { ChatLogKind } from '../enums/chat-log-kind.enum';
import { LocalePack } from '../locales/locale-pack';
import { Lang } from '../locales/lang';
import { ChatClassification } from './chat-classification';
import { ChatOwner } from './chat-identity';

/**
 * Состояние одного запроса.
 *
 * Живёт вместе с запросом: по нему считается число вызовов модели и
 * пишется строка метрик с веткой обработки. Здесь же лежат данные,
 * которые нужны всем веткам ответа: кто спрашивает и что именно.
 */
export interface ChatRequestContext {
  /** Язык, определённый на входе и едущий вместе с запросом. */
  lang: Lang;
  /** Ветка обработки для метрик. */
  branch: ChatBranch;
  /** Сколько раз вызвана модель. */
  llmCalls: number;
  /** Когда запрос начался: по нему считается длительность. */
  startedAt: number;
  /** Дневной лимит уже проверен в этом запросе. */
  limitChecked: boolean;
  /** Владелец диалога: пользователь или гостевая сессия. */
  owner: ChatOwner;
  /** Ключ диалога в памяти процесса. */
  ownerKey: string;
  /** Спрашивает гость: у гостей свои суточные бюджеты. */
  isGuest?: boolean;
  /** Адрес клиента: по нему считается суточный бюджет гостя. */
  clientIp?: string;
  /** Роль, от имени которой задан вопрос. */
  userRole: Role;
  /** Исходный текст запроса. */
  request: string;
  /** Языковой пак выбранного языка. */
  pack: LocalePack;
}

/**
 * Что записать в журнал чата.
 *
 * Владелец, роль и текст запроса берутся из контекста запроса, поэтому
 * в параметрах остаётся только содержимое ответа.
 */
export interface FinishParams {
  /** Текст ответа. */
  answer: string;
  /** Вид записи в журнале. */
  kind: ChatLogKind;
  /** Тип документа, по которому построен ответ. */
  documentType: DocumentType;
  /** Сколько фрагментов базы знаний нашлось. */
  chunksFound?: number;
}

/**
 * Результат распознавания запроса про заказы.
 *
 * useTemplate отвечает на вопрос, показывать ли сырой блок заказа или
 * отдать данные модели, чтобы она сформулировала ответ на конкретный
 * вопрос пользователя.
 */
export interface LiveMatch {
  /** Распознанный запрос. */
  classification: ChatClassification;
  /** Показать ли готовый блок заказа вместо ответа модели. */
  useTemplate: boolean;
}
