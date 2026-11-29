import type { OrderStatus } from '../types';

/**
 * Отменён ли заказ.
 *
 * Отмена бывает трёх видов: клиентом, курьером и менеджером. Для интерфейса
 * это один статус: заказ закрыт и позиции больше не меняются.
 */
export const isCancel = (s: OrderStatus): boolean =>
  s === 'CANCELLED_CUSTOMER' ||
  s === 'CANCELLED_COURIER' ||
  s === 'CANCELLED_STAFF';

/** Закрыт ли заказ: выполнен или отменён. */
export const isClosed = (s?: OrderStatus): boolean =>
  s === 'COMPLETED' || (s !== undefined && isCancel(s));
