import { BadRequestException } from '@nestjs/common';

import { OrdersRepository } from './orders.repository';
import { Order } from './order.entity';
import { EntityNotFoundException } from '../exceptions/types/entity-not-found.exception';
import { OrderItem } from '../order-items/order-item.entity';
import { OrderItemsRepository } from '../order-items/order-items.repository';
import { MenuItemsService } from '../menu-items/menu-items.service';

import {
  MAX_ITEMS_PER_ORDER,
  MAX_ORDER_TOTAL,
  MAX_QUANTITY_PER_ITEM,
} from './validation/order-limits';

/**
 * Сумма позиций заказа.
 *
 * Цена блюда приходит из Postgres строкой: колонка объявлена как decimal,
 * и без приведения к числу сумма получалась бы строкой «25.909999».
 */
const itemsTotal = (items: OrderItem[]): number =>
  items.reduce(
    (sum: number, item: OrderItem): number =>
      sum + Number(item.menuItem.price) * item.quantity,
    0,
  );

/**
 * Проверяет лимит суммы заказа.
 */
const checkTotalLimit = (
  orderId: number,
  otherItems: OrderItem[],
  extra: number,
): void => {
  const current: number = itemsTotal(otherItems);

  if (current + extra > MAX_ORDER_TOTAL) {
    throw new BadRequestException(
      `Order id ${orderId} total cannot exceed ${MAX_ORDER_TOTAL}`,
    );
  }
};

/**
 * Позиции заказа гостя.
 *
 * Отдельный помощник отвечает только за содержимое заказа: добавление,
 * изменение и удаление позиций. Проверки прав и сборка ответа остаются
 * в GuestOrdersService.
 */
export class GuestOrderItems {
  constructor(
    private readonly repository: OrdersRepository,
    private readonly orderItemsRepository: OrderItemsRepository,
    private readonly menuItemsService: MenuItemsService,
  ) {}

  /**
   * Добавляет позицию в заказ гостя.
   *
   * Если такая позиция уже есть, её количество увеличивается.
   */
  async addItem(
    order: Order,
    menuItemId: number,
    quantity: number,
  ): Promise<void> {
    const menuItem =
      await this.menuItemsService.getActiveEntityWithRestaurantById(menuItemId);

    if (menuItem.menu.restaurant.id !== order.restaurant.id) {
      throw new BadRequestException(
        `Menu item id ${menuItem.id} does not belong to restaurant id ${order.restaurant.id}`,
      );
    }

    const activeItems: OrderItem[] =
      await this.repository.findActiveItemsByOrderId(order.id);

    const existing: OrderItem | undefined = activeItems.find(
      (item: OrderItem): boolean => item.menuItem.id === menuItem.id,
    );

    if (existing) {
      const newQuantity: number = existing.quantity + quantity;

      if (newQuantity > MAX_QUANTITY_PER_ITEM) {
        throw new BadRequestException(
          `Item id ${existing.id} cannot contain more than ${MAX_QUANTITY_PER_ITEM} items`,
        );
      }

      checkTotalLimit(
        order.id,
        activeItems.filter(
          (item: OrderItem): boolean => item.id !== existing.id,
        ),
        Number(menuItem.price) * newQuantity,
      );

      existing.quantity = newQuantity;

      await this.orderItemsRepository.save(existing);
    } else {
      if (activeItems.length >= MAX_ITEMS_PER_ORDER) {
        throw new BadRequestException(
          `Order id ${order.id} cannot contain more than ${MAX_ITEMS_PER_ORDER} items`,
        );
      }

      checkTotalLimit(order.id, activeItems, Number(menuItem.price) * quantity);

      const entity: OrderItem = new OrderItem();

      entity.order = order;
      entity.menuItem = menuItem;
      entity.quantity = quantity;
      entity.active = true;

      await this.orderItemsRepository.save(entity);
    }

    await this.recalculateOrderTotal(order);
  }

  /**
   * Изменяет количество позиции в заказе гостя.
   */
  async updateItem(
    order: Order,
    itemId: number,
    newQuantity: number,
  ): Promise<void> {
    const activeItems: OrderItem[] =
      await this.repository.findActiveItemsByOrderId(order.id);

    const item: OrderItem | undefined = activeItems.find(
      (orderItem: OrderItem): boolean => orderItem.id === itemId,
    );

    if (!item) {
      throw new EntityNotFoundException(OrderItem.name, itemId);
    }

    checkTotalLimit(
      order.id,
      activeItems.filter(
        (orderItem: OrderItem): boolean => orderItem.id !== item.id,
      ),
      Number(item.menuItem.price) * newQuantity,
    );

    item.quantity = newQuantity;

    await this.orderItemsRepository.save(item);

    await this.recalculateOrderTotal(order);
  }

  /**
   * Удаляет позицию из заказа гостя.
   */
  async removeItem(order: Order, itemId: number): Promise<void> {
    const activeItems: OrderItem[] =
      await this.repository.findActiveItemsByOrderId(order.id);

    const item: OrderItem | undefined = activeItems.find(
      (orderItem: OrderItem): boolean => orderItem.id === itemId,
    );

    if (!item) {
      throw new EntityNotFoundException(OrderItem.name, itemId);
    }

    item.active = false;

    await this.orderItemsRepository.save(item);

    await this.recalculateOrderTotal(order);
  }

  /**
   * Пересчитывает сумму заказа по активным позициям.
   */
  private async recalculateOrderTotal(order: Order): Promise<void> {
    const items: OrderItem[] = await this.repository.findActiveItemsByOrderId(
      order.id,
    );

    const total: number = itemsTotal(items);

    order.totalPrice = Math.round(total * 100) / 100;

    await this.repository.save(order);
  }
}
