import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, apiList } from '../api';
import { translate, useT } from '../i18n';
import { canAssignCourier } from '../types';
import type {
  OrderDto,
  OrderItemDto,
  OrderStatus,
  Role,
  UserDto,
} from '../types';
import { ErrorBanner, SuccessBanner, statusLabel } from '../ui';
import { OrderCard } from './OrderCard';
import { isCancel, isClosed } from './order-status';

export default function OrdersView({ role }: { role: Role }) {
  const t = useT();
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [items, setItems] = useState<OrderItemDto[]>([]);
  const [couriers, setCouriers] = useState<UserDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const isStaff: boolean = canAssignCourier(role);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const [ordersData, itemsData] = await Promise.all([
        apiList<OrderDto>('/orders'),
        apiList<OrderItemDto>('/order-items'),
      ]);

      setOrders([...ordersData].sort((a, b) => b.id - a.id));
      setItems(itemsData);

      if (isStaff) {
        try {
          const users = await apiList<UserDto>('/users');

          setCouriers(users.filter((u) => u.role === 'COURIER'));
        } catch {
          // Список курьеров нужен только для ручного назначения.
          setCouriers([]);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : translate('views.orders.loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [isStaff]);

  useEffect(() => {
    void load();
  }, [load]);

  const itemsByOrder = useMemo(() => {
    const map = new Map<number, OrderItemDto[]>();

    for (const it of items) {
      const list = map.get(it.orderId) ?? [];

      list.push(it);
      map.set(it.orderId, list);
    }

    return map;
  }, [items]);

  // Пустой NEW без позиций = пустая корзина, не показываем.
  const { active, history } = useMemo(() => {
    const visible = orders.filter(
      (o) =>
        !(o.status === 'NEW' && (itemsByOrder.get(o.id)?.length ?? 0) === 0),
    );

    return {
      active: visible.filter((o) => !isClosed(o.status)),
      history: visible.filter((o) => isClosed(o.status)),
    };
  }, [orders, itemsByOrder]);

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
        err instanceof Error ? err.message : t('views.orders.operationFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const setStatus = (id: number, status: OrderStatus) => {
    if (
      isCancel(status) &&
      !window.confirm(t('views.orders.cancelConfirm', { id }))
    ) {
      return Promise.resolve();
    }

    return run(
      () =>
        api(`/orders/${id}/set-status/${status}`, {
          method: 'PATCH',
        }),
      t('views.orders.statusChanged', { id, status: statusLabel(status) }),
    );
  };

  const changeCourier = (id: number, courierId: number) =>
    run(
      () =>
        api(`/orders/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ courierId }),
        }),
      t('views.orders.courierAssigned', { id }),
    );

  const changeQty = (item: OrderItemDto, newQuantity: number) =>
    run(
      () =>
        api(`/order-items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            newQuantity,
          }),
        }),
      t('views.orders.qtyUpdated'),
    );

  const removeItem = (id: number) =>
    run(
      () =>
        api(`/order-items/${id}`, {
          method: 'DELETE',
        }),
      t('views.orders.itemRemoved'),
    );

  const renderOrder = (o: OrderDto) => (
    <OrderCard
      key={o.id}
      order={o}
      items={itemsByOrder.get(o.id) ?? []}
      role={role}
      busy={busy}
      couriers={couriers}
      isStaff={isStaff}
      onSetStatus={setStatus}
      onChangeCourier={changeCourier}
      onChangeQty={changeQty}
      onRemoveItem={removeItem}
    />
  );

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('views.orders.title')}</h1>

        <button
          className="btn btn-ghost"
          onClick={() => void load()}
          disabled={loading || busy}
        >
          {t('views.orders.refresh')}
        </button>
      </header>

      {error && <ErrorBanner message={error} onClose={() => setError('')} />}

      {success && (
        <SuccessBanner message={success} onClose={() => setSuccess('')} />
      )}

      {loading ? (
        <div className="empty">{t('views.orders.loading')}</div>
      ) : active.length === 0 && history.length === 0 ? (
        <div className="empty">
          {role === 'CUSTOMER'
            ? t('views.orders.emptyCustomer')
            : t('views.orders.empty')}
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gap: 16,
          }}
        >
          {active.length === 0 && (
            <div className="empty">{t('views.orders.noActive')}</div>
          )}

          {active.map(renderOrder)}

          {history.length > 0 && (
            <details>
              <summary
                style={{
                  cursor: 'pointer',
                  margin: '8px 0',
                }}
              >
                {t('views.orders.history', { count: history.length })}
              </summary>

              <div
                style={{
                  display: 'grid',
                  gap: 16,
                  marginTop: 8,
                }}
              >
                {history.map(renderOrder)}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
