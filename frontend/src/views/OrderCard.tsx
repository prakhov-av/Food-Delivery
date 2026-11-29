import { translate, useT } from '../i18n';
import { canEditItems, nextStatuses } from '../types';
import type {
  OrderDto,
  OrderItemDto,
  OrderStatus,
  Role,
  UserDto,
} from '../types';
import { ORDER_LIMITS } from '../config';
import { StatusBadge, formatDate, formatPrice, statusLabel } from '../ui';
import { isCancel, isClosed } from './order-status';

const actionLabel = (target: OrderStatus): string => {
  if (target === 'ACCEPTED') return translate('views.orders.action.accept');
  if (target === 'COOKING') return translate('views.orders.action.cooking');
  if (target === 'READY') return translate('views.orders.action.ready');
  if (target === 'DELIVERING')
    return translate('views.orders.action.delivering');
  if (target === 'COMPLETED') return translate('views.orders.action.completed');
  if (target === 'CANCELLED_COURIER')
    return translate('views.orders.action.cancelOrder');
  if (isCancel(target)) return translate('views.orders.action.cancel');

  return statusLabel(target);
};

const itemsTotal = (list: OrderItemDto[]): number =>
  list.reduce((sum, it) => sum + Number(it.menuItem.price) * it.quantity, 0);

interface OrderItemsProps {
  list: OrderItemDto[];
  editable: boolean;
  busy: boolean;
  onChangeQty: (item: OrderItemDto, newQuantity: number) => void;
  onRemoveItem: (id: number) => void;
}

/** Позиции заказа: количество меняется, пока заказ редактируется. */
function OrderItems(props: OrderItemsProps) {
  const t = useT();
  const { list, editable, busy, onChangeQty, onRemoveItem } = props;

  if (list.length === 0) {
    return (
      <div className="muted" style={{ marginTop: 8 }}>
        {t('views.orders.noItems')}
      </div>
    );
  }

  return (
    <ul
      style={{
        listStyle: 'none',
        padding: 0,
        margin: '8px 0 0',
      }}
    >
      {list.map((it) => (
        <li
          key={it.id}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginTop: 4,
          }}
        >
          <span style={{ flex: 1 }}>{it.menuItem.name}</span>

          {editable ? (
            <>
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy || it.quantity <= 1}
                onClick={() => void onChangeQty(it, it.quantity - 1)}
              >
                −
              </button>

              <span>{it.quantity}</span>

              <button
                className="btn btn-ghost btn-sm"
                disabled={
                  busy || it.quantity >= ORDER_LIMITS.maxQuantityPerItem
                }
                onClick={() => void onChangeQty(it, it.quantity + 1)}
              >
                +
              </button>
            </>
          ) : (
            <span>× {it.quantity}</span>
          )}

          <span className="muted">
            {formatPrice(Number(it.menuItem.price) * it.quantity)}
          </span>

          {editable && (
            <button
              className="btn btn-danger btn-sm"
              disabled={busy}
              onClick={() => void onRemoveItem(it.id)}
            >
              ✕
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

interface OrderActionsProps {
  order: OrderDto;
  role: Role;
  primary: OrderStatus[];
  forced: OrderStatus[];
  busy: boolean;
  hasItems: boolean;
  onSetStatus: (id: number, status: OrderStatus) => void;
}

/** Кнопки смены статуса: обычные переходы и «принудительно». */
function OrderActions(props: OrderActionsProps) {
  const t = useT();
  const { order, primary, forced, busy, hasItems, onSetStatus } = props;

  if (primary.length === 0 && forced.length === 0) {
    return null;
  }

  return (
    <div className="card-actions" style={{ marginTop: 8 }}>
      {primary.map((s) => (
        <button
          key={s}
          className={`btn btn-sm ${isCancel(s) ? 'btn-danger' : 'btn-primary'}`}
          disabled={busy || (s === 'ACCEPTED' && !hasItems)}
          onClick={() => void onSetStatus(order.id, s)}
        >
          {actionLabel(s)}
        </button>
      ))}

      {forced.length > 0 && (
        <select
          className="status-select"
          value=""
          disabled={busy}
          onChange={(e) => {
            if (e.target.value) {
              void onSetStatus(order.id, e.target.value as OrderStatus);
            }
          }}
        >
          <option value="">{t('views.orders.forcedStatus')}</option>

          {forced.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

interface OrderCardProps {
  order: OrderDto;
  items: OrderItemDto[];
  role: Role;
  busy: boolean;
  couriers: UserDto[];
  isStaff: boolean;
  onSetStatus: (id: number, status: OrderStatus) => void;
  onChangeCourier: (id: number, courierId: number) => void;
  onChangeQty: (item: OrderItemDto, newQuantity: number) => void;
  onRemoveItem: (id: number) => void;
}

/** Карточка заказа: данные, позиции и доступные действия. */
function OrderCard(props: OrderCardProps) {
  const t = useT();
  const {
    order,
    items,
    role,
    busy,
    couriers,
    isStaff,
    onSetStatus,
    onChangeCourier,
    onChangeQty,
    onRemoveItem,
  } = props;

  const list = items;
  const editable = canEditItems(role, order.status);
  const closed = isClosed(order.status);

  // Администратор получает кнопки менеджера, остальные статусы лежат в списке «Принудительно».
  const primary: OrderStatus[] =
    role === 'ADMIN'
      ? nextStatuses('MANAGER', order.status)
      : nextStatuses(role, order.status);

  const forced: OrderStatus[] =
    role === 'ADMIN'
      ? nextStatuses('ADMIN', order.status).filter((s) => !primary.includes(s))
      : [];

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
        {t('views.orders.customerLine', {
          customer: order.customer?.name ?? t('session.guest'),
          date: formatDate(order.createdAt),
        })}
      </div>

      <div style={{ marginTop: 4 }}>
        <b>{t('views.orders.courierLabel')}</b>{' '}
        {isStaff && !closed && couriers.length > 0 ? (
          <select
            value={order.courier?.id ?? ''}
            disabled={busy}
            onChange={(e) => {
              const id = Number(e.target.value);

              if (id) {
                void onChangeCourier(order.id, id);
              }
            }}
          >
            {!order.courier && (
              <option value="">{t('views.orders.courierUnassigned')}</option>
            )}

            {couriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          (order.courier?.name ?? t('views.orders.courierUnassigned'))
        )}
      </div>

      {order.status === 'READY' && !order.courier && (
        <div className="muted" style={{ marginTop: 4 }}>
          {isStaff
            ? t('views.orders.noCourierStaff')
            : t('views.orders.noCourierCustomer')}
        </div>
      )}

      {order.status === 'DELIVERING' && order.courier && (
        <div className="muted" style={{ marginTop: 4 }}>
          {t('views.orders.courierDelivering', { name: order.courier.name })}
        </div>
      )}

      <OrderItems
        list={list}
        editable={editable}
        busy={busy}
        onChangeQty={onChangeQty}
        onRemoveItem={onRemoveItem}
      />

      <div style={{ marginTop: 8 }}>
        <b>
          {t('views.orders.total', { price: formatPrice(itemsTotal(list)) })}
        </b>
      </div>

      <OrderActions
        order={order}
        role={role}
        primary={primary}
        forced={forced}
        busy={busy}
        hasItems={list.length > 0}
        onSetStatus={onSetStatus}
      />
    </div>
  );
}

export { OrderCard };
