import type { OrderItemDto } from '../types';

/**
 * Позиция в корзине.
 *
 * Ключ строим по id блюда, а не по id позиции заказа:
 * заказ может содержать несколько позиций одного блюда,
 * в корзине они должны выглядеть одной строкой.
 */
export interface CartLine {
  key: string;
  name: string;
  price: number;
  quantity: number;
}

/** Собирает корзину из позиций заказа: одинаковые блюда схлопываются. */
export const toCartLines = (items: OrderItemDto[]): CartLine[] => {
  const lines = new Map<string, CartLine>();

  for (const item of items) {
    const key = `menu:${item.menuItem.id}`;
    const existing = lines.get(key);

    if (existing) {
      existing.quantity += item.quantity;

      continue;
    }

    lines.set(key, {
      key,
      name: item.menuItem.name,
      price: Number(item.menuItem.price),
      quantity: item.quantity,
    });
  }

  return [...lines.values()];
};

/** Добавляет строку в корзину, увеличивая количество уже существующей. */
export const mergeLine = (lines: CartLine[], line: CartLine): CartLine[] => {
  const existing = lines.find((item) => item.key === line.key);

  if (!existing) {
    return [...lines, line];
  }

  return lines.map((item) =>
    item.key === line.key
      ? { ...item, quantity: item.quantity + line.quantity }
      : item,
  );
};
