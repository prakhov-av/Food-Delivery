import { useT } from '../i18n';
import { guestNextStatuses } from '../types';
import type { GuestOrderDto, OrderStatus } from '../types';
import { StatusBadge, formatDate, formatPrice, statusLabel } from '../ui';

const itemsTotal = (guestOrder: GuestOrderDto): number =>
  guestOrder.items.reduce(
    (sum, item) => sum + Number(item.menuItem.price) * item.quantity,
    0,
  );

interface GuestOrderCardProps {
  guestOrder: GuestOrderDto;
  busy: boolean;
  onStatus: (orderId: number, status: OrderStatus) => void;
  onQty: (orderId: number, itemId: number, quantity: number) => void;
  onRemove: (orderId: number, itemId: number) => void;
}

/**
 * Карточка заказа гостевой сессии.
 *
 * Гость сам выбирает статус заказа: это позволяет ассистенту
 * отвечать по фактическому состоянию заказа.
 */
function GuestOrderCard(props: GuestOrderCardProps) {
  const t = useT();
  const { guestOrder, busy, onStatus, onQty, onRemove } = props;

  const order = guestOrder.order;
  const list = guestOrder.items;
  const editable = order.status === 'NEW';
  const next = guestNextStatuses(order.status);

  return (
    <div className="card" style={{ padding: 16 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <h3>
          #{order.id} · {order.restaurant?.name ?? '—'}
        </h3>

        <StatusBadge status={order.status} />
      </div>

      <div className="muted" style={{ marginTop: 4 }}>
        {t('views.guestOrders.guestLine', {
          date: formatDate(order.createdAt),
        })}
      </div>

      {list.length === 0 ? (
        <div className="muted" style={{ marginTop: 8 }}>
          {t('views.guestOrders.noItems')}
        </div>
      ) : (
        <ul
          style={{
            listStyle: 'none',
            padding: 0,
            margin: '8px 0 0',
          }}
        >
          {list.map((item) => (
            <li
              key={item.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 4,
              }}
            >
              <span style={{ flex: 1 }}>{item.menuItem.name}</span>

              {editable ? (
                <>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={busy || item.quantity <= 1}
                    onClick={() =>
                      void onQty(order.id, item.id, item.quantity - 1)
                    }
                  >
                    −
                  </button>

                  <span>{item.quantity}</span>

                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void onQty(order.id, item.id, item.quantity + 1)
                    }
                  >
                    +
                  </button>
                </>
              ) : (
                <span>× {item.quantity}</span>
              )}

              <span className="muted">
                {formatPrice(Number(item.menuItem.price) * item.quantity)}
              </span>

              {editable && (
                <button
                  className="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={() => void onRemove(order.id, item.id)}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div style={{ marginTop: 8 }}>
        <b>
          {t('views.guestOrders.total', {
            price: formatPrice(itemsTotal(guestOrder)),
          })}
        </b>
      </div>

      {next.length > 0 && (
        <div className="card-actions" style={{ marginTop: 8 }}>
          {next.map((status) => (
            <button
              key={status}
              className="btn btn-primary btn-sm"
              disabled={busy || (status === 'ACCEPTED' && list.length === 0)}
              onClick={() => void onStatus(order.id, status)}
            >
              {statusLabel(status)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export { GuestOrderCard };
