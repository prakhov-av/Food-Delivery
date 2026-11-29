import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiList } from '../api';
import {
  addGuestOrderItem,
  getGuestOrders,
  getOrCreateGuestOrder,
} from '../guest';
import { canCreateOrder } from '../types';
import { ORDER_LIMITS } from '../config';
import { translate, useT } from '../i18n';
import type {
  MenuDto,
  MenuItemDto,
  OrderDto,
  OrderItemDto,
  RestaurantDto,
  Role,
} from '../types';
import { CollapsibleForm, ErrorBanner, SuccessBanner } from '../ui';
import { CartPanel, FlyToCart } from './DishCart';
import type { FlyState } from './DishCart';
import { DishCard, DishEditCard } from './DishCard';
import type { DishEdit } from './DishCard';
import { mergeLine, toCartLines } from './cart';
import type { CartLine } from './cart';

const FLY_DURATION_MS = 700;

export default function DishesView({
  restaurant,
  menu,
  canManage,
  role,
  userId,
  isGuest,
  onBack,
}: {
  restaurant: RestaurantDto;
  menu: MenuDto;
  canManage: boolean;
  role: Role;
  userId: number;
  isGuest: boolean;
  onBack: () => void;
}) {
  const t = useT();
  const canOrder: boolean = canCreateOrder(role);
  const [items, setItems] = useState<MenuItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    name: '',
    description: '',
    price: '',
  });

  const [editId, setEditId] = useState<number | null>(null);

  const [edit, setEdit] = useState<DishEdit>({
    newName: '',
    newDescription: '',
    newPrice: '',
  });

  const [qty, setQty] = useState<Record<number, string>>({});

  // Корзина: состав заказа, который видно сразу после нажатия «В заказ».
  const [cartLines, setCartLines] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [fly, setFly] = useState<FlyState | null>(null);
  const [pulseKey, setPulseKey] = useState(0);

  const cartButtonRef = useRef<HTMLButtonElement>(null);
  const flyTimerRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      setItems(await api<MenuItemDto[]>(`/menu-items?menuId=${menu.id}`));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : translate('views.dishes.loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [menu.id]);

  /**
   * Загружает состав корзины.
   *
   * У гостя заказ принадлежит гостевой сессии, у пользователя —
   * его собственные активные позиции.
   */
  const loadCart = useCallback(async () => {
    try {
      if (isGuest) {
        const orders = await getGuestOrders();
        const draft = orders.find(
          (order) =>
            order.order.restaurant?.id === restaurant.id &&
            order.order.status === 'NEW',
        );

        setCartLines(draft ? toCartLines(draft.items) : []);

        return;
      }

      setCartLines(toCartLines(await apiList<OrderItemDto>('/order-items')));
    } catch {
      // Корзина вспомогательная: её сбой не должен ломать страницу блюд.
    }
  }, [isGuest, restaurant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  useEffect(
    () => () => {
      if (flyTimerRef.current !== null) {
        window.clearTimeout(flyTimerRef.current);
      }
    },
    [],
  );

  const run = async (action: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setError('');
    setSuccess('');

    try {
      await action();
      setSuccess(successMessage);
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('views.dishes.operationFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      await api('/menu-items', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          price: Number(form.price),
          menuId: menu.id,
        }),
      });

      setForm({
        name: '',
        description: '',
        price: '',
      });
    }, t('views.dishes.added'));

  const saveEdit = (id: number) =>
    run(async () => {
      await api(`/menu-items/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          newName: edit.newName,
          newDescription: edit.newDescription,
          newPrice: Number(edit.newPrice),
        }),
      });

      setEditId(null);
    }, t('views.dishes.updated'));

  const remove = (id: number) =>
    run(
      () =>
        api(`/menu-items/${id}`, {
          method: 'DELETE',
        }),
      t('views.dishes.deactivated'),
    );

  const changeEdit = (patch: Partial<DishEdit>) =>
    setEdit((current) => ({ ...current, ...patch }));

  const changeQty = (id: number, value: string) =>
    setQty((current) => ({ ...current, [id]: value }));

  const startEdit = (item: MenuItemDto) => {
    setEditId(item.id);
    setEdit({
      newName: item.name,
      newDescription: item.description,
      newPrice: String(item.price),
    });
  };

  /**
   * Запускает анимацию: карточка блюда летит к иконке корзины.
   */
  const startFly = (item: MenuItemDto, source: HTMLElement | null) => {
    const target = cartButtonRef.current;

    if (!target) {
      return;
    }

    const from = (source ?? target).getBoundingClientRect();
    const to = target.getBoundingClientRect();

    const x = from.left + from.width / 2;
    const y = from.top + from.height / 2;

    setFly({
      name: item.name,
      x,
      y,
      dx: to.left + to.width / 2 - x,
      dy: to.top + to.height / 2 - y,
    });

    if (flyTimerRef.current !== null) {
      window.clearTimeout(flyTimerRef.current);
    }

    flyTimerRef.current = window.setTimeout(() => {
      setFly(null);
      flyTimerRef.current = null;
    }, FLY_DURATION_MS);
  };

  /**
   * Корзина = заказ в статусе NEW в этом ресторане.
   * Создаётся при первом добавлении.
   *
   * Позиция появляется в корзине сразу, до ответа сервера:
   * так видно, что блюдо уходит в заказ, а не просто «обновляется страница».
   */
  const addToOrder = async (item: MenuItemDto, source: HTMLElement | null) => {
    const quantity = Math.min(
      ORDER_LIMITS.maxQuantityPerItem,
      Math.max(1, Math.floor(Number(qty[item.id] ?? '1')) || 1),
    );

    setAddingId(item.id);
    setError('');

    const snapshot = cartLines;

    setCartLines((lines) =>
      mergeLine(lines, {
        key: `menu:${item.id}`,
        name: item.name,
        price: Number(item.price),
        quantity,
      }),
    );

    startFly(item, source);
    setPulseKey((key) => key + 1);

    try {
      if (isGuest) {
        // У гостя заказ принадлежит гостевой сессии, а не пользователю.
        const draft = await getOrCreateGuestOrder(restaurant.id);

        const updated = await addGuestOrderItem(
          draft.order.id,
          item.id,
          quantity,
        );

        setCartLines(toCartLines(updated.items));
      } else {
        const orders = await apiList<OrderDto>('/orders');

        let order = orders.find(
          (o) => o.status === 'NEW' && o.restaurant?.id === restaurant.id,
        );

        if (!order) {
          order = await api<OrderDto>('/orders', {
            method: 'POST',
            body: JSON.stringify({
              customerId: userId,
              restaurantId: restaurant.id,
            }),
          });
        }

        await api('/order-items', {
          method: 'POST',
          body: JSON.stringify({
            orderId: order.id,
            menuItemId: item.id,
            quantity,
          }),
        });

        // Состав заказа у пользователя берём с сервера: позиции могут
        // уже существовать, и их количество посчитает бэкенд.
        void loadCart();
      }

      setQty({
        ...qty,
        [item.id]: '1',
      });

      setSuccess(t('views.dishes.addedToOrder', { name: item.name }));
    } catch (err) {
      setCartLines(snapshot);
      setError(
        err instanceof Error ? err.message : t('views.dishes.addToOrderFailed'),
      );
    } finally {
      setAddingId(null);
    }
  };

  const cartCount = cartLines.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = cartLines.reduce(
    (sum, line) => sum + line.price * line.quantity,
    0,
  );

  return (
    <div className="view">
      <header className="view-header view-header-redesign">
        <div className="view-header-main">
          <button className="view-back-link" onClick={onBack}>
            {t('views.dishes.back', { name: restaurant.name })}
          </button>

          <h1>{t('views.dishes.title', { name: menu.name })}</h1>
        </div>

        <div className="view-header-actions">
          <button
            className="btn btn-ghost view-refresh-button"
            onClick={() => void load()}
          >
            {t('views.dishes.refresh')}
          </button>
        </div>
      </header>

      {error && <ErrorBanner message={error} onClose={() => setError('')} />}

      {success && (
        <SuccessBanner message={success} onClose={() => setSuccess('')} />
      )}

      {canManage && (
        <CollapsibleForm
          title={t('views.dishes.addTitle')}
          onSubmit={create}
          busy={busy}
        >
          <label>
            {t('views.dishes.nameLatin')}
            <input
              value={form.name}
              onChange={(e) =>
                setForm({
                  ...form,
                  name: e.target.value,
                })
              }
              required
              minLength={2}
            />
          </label>

          <label>
            {t('views.dishes.description')}
            <input
              value={form.description}
              onChange={(e) =>
                setForm({
                  ...form,
                  description: e.target.value,
                })
              }
              required
              minLength={2}
            />
          </label>

          <label>
            {t('views.dishes.priceWithEuro')}
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={form.price}
              onChange={(e) =>
                setForm({
                  ...form,
                  price: e.target.value,
                })
              }
              required
            />
          </label>
        </CollapsibleForm>
      )}

      {loading ? (
        <div className="empty">{t('views.dishes.loading')}</div>
      ) : items.length === 0 ? (
        <div className="empty">{t('views.dishes.empty')}</div>
      ) : (
        <div className="cards-grid dishes-grid">
          {items.map((item) =>
            canManage && editId === item.id ? (
              <DishEditCard
                key={item.id}
                itemId={item.id}
                edit={edit}
                onChange={changeEdit}
                onSave={saveEdit}
                onCancel={() => setEditId(null)}
              />
            ) : (
              <DishCard
                key={item.id}
                item={item}
                canManage={canManage}
                canOrder={canOrder}
                busy={busy}
                adding={addingId !== null}
                quantity={qty[item.id] ?? '1'}
                onQuantityChange={changeQty}
                onAddToOrder={(target, source) =>
                  void addToOrder(target, source)
                }
                onStartEdit={startEdit}
                onRemove={remove}
              />
            ),
          )}
        </div>
      )}

      {fly && <FlyToCart fly={fly} />}

      <button
        ref={cartButtonRef}
        type="button"
        className="cart-button"
        onClick={() => setCartOpen((open) => !open)}
        aria-label={t('views.dishes.cartAria')}
      >
        <span className="cart-button__icon">🛒</span>

        {cartCount > 0 && (
          <span key={pulseKey} className="cart-badge">
            {cartCount}
          </span>
        )}
      </button>

      {cartOpen && (
        <CartPanel
          lines={cartLines}
          total={cartTotal}
          onClose={() => setCartOpen(false)}
        />
      )}
    </div>
  );
}
