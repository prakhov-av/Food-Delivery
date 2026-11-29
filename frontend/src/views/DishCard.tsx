import { useT } from '../i18n';
import { ORDER_LIMITS } from '../config';
import type { MenuItemDto } from '../types';
import { formatPrice } from '../ui';

/** Значения формы правки блюда. */
export interface DishEdit {
  newName: string;
  newDescription: string;
  newPrice: string;
}

interface DishEditCardProps {
  edit: DishEdit;
  onChange: (patch: Partial<DishEdit>) => void;
  onSave: (id: number) => void;
  onCancel: () => void;
  itemId: number;
}

/** Карточка блюда в режиме правки. */
function DishEditCard(props: DishEditCardProps) {
  const t = useT();
  const { edit, onChange, onSave, onCancel, itemId } = props;

  return (
    <div className="card dish-card">
      <div className="form-grid">
        <label>
          {t('views.dishes.name')}
          <input
            value={edit.newName}
            onChange={(e) => onChange({ newName: e.target.value })}
          />
        </label>

        <label>
          {t('views.dishes.description')}
          <input
            value={edit.newDescription}
            onChange={(e) => onChange({ newDescription: e.target.value })}
          />
        </label>

        <label>
          {t('views.dishes.price')}
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={edit.newPrice}
            onChange={(e) => onChange({ newPrice: e.target.value })}
          />
        </label>

        <div className="inline-form">
          <button
            className="btn btn-primary btn-sm"
            onClick={() => onSave(itemId)}
          >
            {t('views.dishes.save')}
          </button>

          <button className="btn btn-ghost btn-sm" onClick={onCancel}>
            {t('views.dishes.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}

interface DishCardProps {
  item: MenuItemDto;
  canManage: boolean;
  canOrder: boolean;
  busy: boolean;
  adding: boolean;
  quantity: string;
  onQuantityChange: (id: number, value: string) => void;
  onAddToOrder: (item: MenuItemDto, source: HTMLElement | null) => void;
  onStartEdit: (item: MenuItemDto) => void;
  onRemove: (id: number) => void;
}

/** Карточка блюда: описание, добавление в заказ и действия менеджера. */
function DishCard(props: DishCardProps) {
  const t = useT();
  const {
    item,
    canManage,
    canOrder,
    busy,
    adding,
    quantity,
    onQuantityChange,
    onAddToOrder,
    onStartEdit,
    onRemove,
  } = props;

  return (
    <div className="card dish-card">
      <div className="dish-head">
        <h3>{item.name}</h3>
        <span className="dish-price">{formatPrice(item.price)}</span>
      </div>

      <p className="dish-description">{item.description}</p>

      {canOrder && (
        <div className="inline-form">
          <input
            type="number"
            min="1"
            max={ORDER_LIMITS.maxQuantityPerItem}
            className="qty-input"
            value={quantity}
            onChange={(e) => onQuantityChange(item.id, e.target.value)}
          />

          <button
            className="btn btn-primary btn-sm"
            disabled={adding}
            onClick={(event) =>
              onAddToOrder(item, event.currentTarget.closest('.dish-card'))
            }
          >
            {t('views.dishes.addToOrder')}
          </button>
        </div>
      )}

      {canManage && (
        <div className="card-actions">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => onStartEdit(item)}
          >
            {t('views.dishes.edit')}
          </button>

          <button
            className="btn btn-danger btn-sm"
            onClick={() => onRemove(item.id)}
            disabled={busy}
          >
            {t('views.dishes.delete')}
          </button>
        </div>
      )}
    </div>
  );
}

export { DishCard, DishEditCard };
