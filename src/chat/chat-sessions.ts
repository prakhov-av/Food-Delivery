import { ChatMessage } from './types/chat-message';

/**
 * Сколько сессий держится в памяти.
 *
 * Карты памяти процесса живут, пока живёт процесс: без границы каждый
 * гость добавлял ключ, и память росла вместе с числом посетителей.
 */
const MAX_SESSION_ENTRIES = 5000;

/** Сколько последних реплик диалога уходит в запрос к модели. */
export const MAX_HISTORY_MESSAGES = 10;

/**
 * Диалоги, которые живут в памяти процесса.
 *
 * Здесь хранится то, что не должно попадать в базу: последние реплики
 * диалога и номер последнего заказа гостя. Всё ограничено по размеру,
 * иначе процесс разрастался бы вместе с числом посетителей.
 */
export class ChatSessions {
  private readonly chatHistory: Map<string, ChatMessage[]> = new Map();

  private readonly lastOrderIds: Map<string, number> = new Map();

  /**
   * Кладёт значение в карту памяти, ограничивая её размер.
   *
   * Значение становится самым свежим, а самое старое вытесняется, когда
   * карта переполняется.
   */
  private setBounded<K, V>(
    map: Map<K, V>,
    key: K,
    value: V,
    limit: number = MAX_SESSION_ENTRIES,
  ): void {
    map.delete(key);
    map.set(key, value);

    if (map.size > limit) {
      for (const oldest of map.keys()) {
        map.delete(oldest);

        break;
      }
    }
  }

  /** История диалога из памяти процесса. */
  history(ownerKey: string): ChatMessage[] | undefined {
    return this.chatHistory.get(ownerKey);
  }

  /** Сохраняет историю диалога, загруженную из журнала. */
  setHistory(ownerKey: string, history: ChatMessage[]): void {
    this.setBounded(this.chatHistory, ownerKey, [...history]);
  }

  /** Дописывает реплику в историю диалога. */
  addMessage(ownerKey: string, userRequest: string, aiResponse: string): void {
    const message = new ChatMessage();

    message.userRequest = userRequest;
    message.aiAnswer = aiResponse;

    const history = this.chatHistory.get(ownerKey) ?? [];

    history.push(message);

    this.setBounded(
      this.chatHistory,
      ownerKey,
      history.slice(-MAX_HISTORY_MESSAGES),
    );
  }

  /** Номер последнего заказа, о котором спрашивал диалог. */
  lastOrderId(ownerKey: string): number | undefined {
    return this.lastOrderIds.get(ownerKey);
  }

  /** Запоминает номер последнего заказа диалога. */
  rememberOrderId(ownerKey: string, orderId: number): void {
    this.setBounded(this.lastOrderIds, ownerKey, orderId);
  }

  /** Забывает номер последнего заказа: запрос был не про заказы. */
  forgetOrderId(ownerKey: string): void {
    this.lastOrderIds.delete(ownerKey);
  }

  /** Удаляет диалог из памяти процесса. */
  clear(ownerKey: string): void {
    this.chatHistory.delete(ownerKey);
    this.lastOrderIds.delete(ownerKey);
  }
}
