import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  getGuestOrders,
  removeGuestOrderItem,
  setGuestOrderStatus,
  updateGuestOrderItem,
} from '../guest';
import type { GuestOrderDto, OrderStatus } from '../types';
import { translate, useT } from '../i18n';
import { ErrorBanner, SuccessBanner, statusLabel } from '../ui';
import { GuestOrderCard } from './GuestOrderCard';

/**
 * Заказы гостевой сессии.
 *
 * Гость сам выбирает статус заказа: это позволяет ассистенту
 * отвечать по фактическому состоянию заказа.
 */
export default function GuestOrdersView() {
  const t = useT();
  const [orders, setOrders] = useState<GuestOrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      setOrders(await getGuestOrders());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : translate('views.guestOrders.loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (
    action: () => Promise<GuestOrderDto>,
    successMessage: string,
  ) => {
    setBusy(true);
    setError('');
    setSuccess('');

    try {
      const updated = await action();

      setOrders((current) =>
        current.map((guestOrder) =>
          guestOrder.order.id === updated.order.id ? updated : guestOrder,
        ),
      );

      setSuccess(successMessage);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('views.guestOrders.operationFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = (orderId: number, status: OrderStatus) =>
    run(
      () => setGuestOrderStatus(orderId, status),
      t('views.guestOrders.statusChanged', {
        id: orderId,
        status: statusLabel(status),
      }),
    );

  const changeQty = (orderId: number, itemId: number, quantity: number) =>
    run(
      () => updateGuestOrderItem(orderId, itemId, quantity),
      t('views.guestOrders.qtyUpdated'),
    );

  const removeItem = (orderId: number, itemId: number) =>
    run(
      () => removeGuestOrderItem(orderId, itemId),
      t('views.guestOrders.itemRemoved'),
    );

  const { active, history } = useMemo(() => {
    const visible = orders.filter(
      (guestOrder) =>
        !(guestOrder.order.status === 'NEW' && guestOrder.items.length === 0),
    );

    return {
      active: visible.filter(
        (guestOrder) => guestOrder.order.status !== 'COMPLETED',
      ),
      history: visible.filter(
        (guestOrder) => guestOrder.order.status === 'COMPLETED',
      ),
    };
  }, [orders]);

  const renderOrder = (guestOrder: GuestOrderDto) => (
    <GuestOrderCard
      key={guestOrder.order.id}
      guestOrder={guestOrder}
      busy={busy}
      onStatus={changeStatus}
      onQty={changeQty}
      onRemove={removeItem}
    />
  );

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('views.guestOrders.title')}</h1>

        <button
          className="btn btn-ghost"
          onClick={() => void load()}
          disabled={loading || busy}
        >
          {t('views.guestOrders.refresh')}
        </button>
      </header>

      {error && <ErrorBanner message={error} onClose={() => setError('')} />}

      {success && (
        <SuccessBanner message={success} onClose={() => setSuccess('')} />
      )}

      {loading ? (
        <div className="empty">{t('views.guestOrders.loading')}</div>
      ) : active.length === 0 && history.length === 0 ? (
        <div className="empty">{t('views.guestOrders.empty')}</div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {active.length === 0 && (
            <div className="empty">{t('views.guestOrders.noActive')}</div>
          )}

          {active.map(renderOrder)}

          {history.length > 0 && (
            <details>
              <summary style={{ cursor: 'pointer', margin: '8px 0' }}>
                {t('views.guestOrders.history', { count: history.length })}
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
