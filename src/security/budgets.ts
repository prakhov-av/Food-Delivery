/**
 * Бюджеты: счётчики «не больше N за окно» для дорогих операций.
 *
 * Чем отличаются от `@Throttle`:
 *  - ключ задаёт код, а не HTTP-запрос: можно считать по адресу
 *    получателя письма, по владельцу чата или по всему сервису сразу;
 *  - окна длинные (час, сутки), а не минута;
 *  - проверка и списание атомарны: `tryConsume` синхронный, поэтому
 *    параллельные запросы не проскакивают между «проверил» и «списал».
 *
 * Глобальные бюджеты (ключ без идентичности клиента) — предохранитель:
 * их нельзя обойти сменой cookie, адреса или токена. Они ограничивают
 * худший случай в деньгах, даже если все остальные лимиты обойдены.
 *
 * Хранилище — память процесса. Это осознанное ограничение: рестарт
 * обнуляет счётчики, а при нескольких репликах каждая считает свои.
 * Для общего хранилища (Redis) достаточно заменить `MemoryBudgetStore`
 * реализацией с теми же двумя методами.
 */

/** Хранилище счётчиков. */
export interface BudgetStore {
  /**
   * Списывает единицу, если после списания счётчик не превысит лимит.
   * Возвращает true, если списание прошло.
   */
  tryConsume(key: string, limit: number, windowMs: number): boolean;

  /** Сколько уже списано в текущем окне. */
  used(key: string): number;

  /** Сбрасывает все счётчики. Нужно тестам. */
  clear(): void;
}

interface Counter {
  count: number;
  resetAt: number;
}

/**
 * Сколько ключей держится в памяти.
 *
 * Без границы бот, меняющий идентичность, раздувал бы карту.
 * При переполнении сначала выбрасываются истёкшие окна, потом самые старые.
 */
const MAX_KEYS = 100_000;

export class MemoryBudgetStore implements BudgetStore {
  private readonly counters: Map<string, Counter> = new Map();

  constructor(private readonly now: () => number = Date.now) {}

  tryConsume(key: string, limit: number, windowMs: number): boolean {
    if (limit <= 0) {
      return true;
    }

    const now: number = this.now();
    let counter: Counter | undefined = this.counters.get(key);

    if (counter === undefined || counter.resetAt <= now) {
      counter = { count: 0, resetAt: now + windowMs };
      this.counters.set(key, counter);
      this.prune(now);
    }

    if (counter.count >= limit) {
      return false;
    }

    counter.count += 1;

    return true;
  }

  used(key: string): number {
    const counter: Counter | undefined = this.counters.get(key);

    if (counter === undefined || counter.resetAt <= this.now()) {
      return 0;
    }

    return counter.count;
  }

  clear(): void {
    this.counters.clear();
  }

  private prune(now: number): void {
    if (this.counters.size <= MAX_KEYS) {
      return;
    }

    for (const [key, counter] of this.counters) {
      if (counter.resetAt <= now) {
        this.counters.delete(key);
      }
    }

    for (const key of this.counters.keys()) {
      if (this.counters.size <= MAX_KEYS) {
        break;
      }

      this.counters.delete(key);
    }
  }
}

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/**
 * Один лимит: имя настройки, значение по умолчанию и окно.
 *
 * 0 в настройке выключает лимит.
 */
export interface BudgetRule {
  readonly env: string;
  readonly fallback: number;
  readonly windowMs: number;
}

/**
 * Все бюджеты приложения.
 *
 * Значения по умолчанию выбраны с запасом над нормальной нагрузкой:
 * предохранитель не должен срабатывать в обычный день. Подстраиваются
 * переменными окружения без деплоя кода.
 */
export const BUDGETS = {
  /** Запросов к модели чата за сутки на весь сервис. */
  chatGlobalDaily: {
    env: 'CHAT_GLOBAL_DAILY_LIMIT',
    fallback: 20_000,
    windowMs: DAY_MS,
  },
  /**
   * Вызовов модели чата за сутки на всех гостей вместе.
   * Гость ничего не стоит атакующему, поэтому у гостей свой котёл:
   * выбрав его, бот не трогает зарегистрированных клиентов.
   */
  chatGuestGlobalDaily: {
    env: 'CHAT_GUEST_GLOBAL_DAILY_LIMIT',
    fallback: 5_000,
    windowMs: DAY_MS,
  },
  /**
   * Сообщений чата за сутки с одного адреса (только для гостей): новая
   * гостевая сессия не даёт новых 50 сообщений. Выше личного лимита,
   * потому что за одним адресом бывает несколько человек (семья,
   * мобильный оператор).
   */
  chatGuestIpDaily: {
    env: 'CHAT_GUEST_IP_DAILY_LIMIT',
    fallback: 300,
    windowMs: DAY_MS,
  },
  /**
   * Сообщений чата за сутки на одного человека (пользователь или гость).
   * Считается каждое сообщение, а не вызов модели.
   */
  chatOwnerDaily: {
    env: 'CHAT_MESSAGES_PER_DAY',
    fallback: 50,
    windowMs: DAY_MS,
  },
  /** Писем за час на весь сервис. */
  emailGlobalHourly: {
    env: 'EMAIL_GLOBAL_HOURLY_LIMIT',
    fallback: 300,
    windowMs: HOUR_MS,
  },
  /** Писем за сутки на один адрес получателя. */
  emailRecipientDaily: {
    env: 'EMAIL_RECIPIENT_DAILY_LIMIT',
    fallback: 3,
    windowMs: DAY_MS,
  },
  /** Регистраций за час с одного адреса. */
  registerIpHourly: {
    env: 'REGISTER_IP_HOURLY_LIMIT',
    fallback: 20,
    windowMs: HOUR_MS,
  },
  /** Новых гостевых сессий за сутки с одного адреса. */
  guestSessionIpDaily: {
    env: 'GUEST_SESSION_IP_DAILY_LIMIT',
    fallback: 200,
    windowMs: DAY_MS,
  },
  /** Новых гостевых сессий в минуту на весь сервис. */
  guestSessionGlobalMinute: {
    env: 'GUEST_SESSION_GLOBAL_MINUTE_LIMIT',
    fallback: 300,
    windowMs: MINUTE_MS,
  },
  /** Неудачных входов за час с одного адреса: спрей паролей. */
  loginFailureIpHourly: {
    env: 'LOGIN_FAILURE_IP_HOURLY_LIMIT',
    fallback: 100,
    windowMs: HOUR_MS,
  },
} as const satisfies Record<string, BudgetRule>;

export type BudgetName = keyof typeof BUDGETS;

/**
 * Читает лимит из окружения.
 *
 * Значение читается на каждом вызове: так тесты и смена переменной
 * без перезапуска кода видят актуальное число.
 */
export function budgetLimit(name: BudgetName): number {
  const rule: BudgetRule = BUDGETS[name];
  const raw: string | undefined = process.env[rule.env];

  if (raw === undefined || raw.trim() === '') {
    return rule.fallback;
  }

  const value: number = Number(raw);

  return Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : rule.fallback;
}

let store: BudgetStore = new MemoryBudgetStore();

/** Подменяет хранилище (Redis в проде, управляемые часы в тестах). */
export function useBudgetStore(next: BudgetStore): void {
  store = next;
}

/** Сбрасывает все счётчики. Нужно тестам. */
export function resetBudgets(): void {
  store.clear();
}

/**
 * Списывает единицу бюджета. false — бюджет исчерпан.
 *
 * `subject` — кто тратит: адрес, получатель, владелец. Для глобальных
 * бюджетов не передаётся.
 */
export function consumeBudget(name: BudgetName, subject = '*'): boolean {
  return store.tryConsume(
    `${name}:${subject}`,
    budgetLimit(name),
    BUDGETS[name].windowMs,
  );
}

/** Остаток бюджета без списания: для проверок «до» дорогой операции. */
export function hasBudget(name: BudgetName, subject = '*'): boolean {
  const limit: number = budgetLimit(name);

  return limit <= 0 || store.used(`${name}:${subject}`) < limit;
}

/**
 * Списывает сразу несколько бюджетов: либо все, либо ни одного.
 *
 * Если хотя бы один исчерпан, уже списанные не возвращаются — это
 * сознательно: исчерпанный бюджет и так закрывает операцию, а возврат
 * открыл бы гонку. Поэтому сначала проверяется остаток всех, и только
 * потом списание.
 */
export function consumeAll(
  entries: ReadonlyArray<readonly [BudgetName, string?]>,
): boolean {
  if (!entries.every(([name, subject]) => hasBudget(name, subject))) {
    return false;
  }

  return entries.every(([name, subject]) => consumeBudget(name, subject));
}
