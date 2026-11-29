import type { CSSProperties } from 'react';
import { useT } from '../i18n';
import { formatPrice } from '../ui';
import type { CartLine } from './cart';

/** Состояние летящего элемента, который летит в корзину. */
export interface FlyState {
  name: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
}

interface FlyToCartProps {
  fly: FlyState;
}

/** Блюдо, летящее к иконке корзины. */
function FlyToCart(props: FlyToCartProps) {
  const { fly } = props;

  return (
    <div
      className="fly-to-cart"
      style={
        {
          '--fly-x': `${fly.x}px`,
          '--fly-y': `${fly.y}px`,
          '--fly-dx': `${fly.dx}px`,
          '--fly-dy': `${fly.dy}px`,
        } as CSSProperties
      }
    >
      <span className="fly-to-cart__name">{fly.name}</span>
    </div>
  );
}

interface CartPanelProps {
  lines: CartLine[];
  total: number;
  onClose: () => void;
}

/** Панель корзины: состав заказа и его сумма. */
function CartPanel(props: CartPanelProps) {
  const t = useT();
  const { lines, total, onClose } = props;

  return (
    <div className="cart-panel">
      <div className="cart-panel__head">
        <span>{t('views.dishes.cartTitle')}</span>

        <button
          type="button"
          className="cart-panel__close"
          onClick={onClose}
          aria-label={t('views.dishes.cartCloseAria')}
        >
          ✕
        </button>
      </div>

      {lines.length === 0 ? (
        <div className="cart-panel__empty">{t('views.dishes.cartEmpty')}</div>
      ) : (
        <ul className="cart-panel__list">
          {lines.map((line) => (
            <li key={line.key}>
              <span className="cart-panel__name">{line.name}</span>
              <span className="cart-panel__qty">× {line.quantity}</span>
              <span className="cart-panel__price">
                {formatPrice(line.price * line.quantity)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="cart-panel__total">
        {t('views.dishes.total', { price: formatPrice(total) })}
      </div>
    </div>
  );
}

export { CartPanel, FlyToCart };
