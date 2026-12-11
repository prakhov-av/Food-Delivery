import {
  consumeAll,
  consumeBudget,
  hasBudget,
  MemoryBudgetStore,
  resetBudgets,
} from './budgets';

describe('budgets', (): void => {
  const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };

  afterEach((): void => {
    process.env = { ...ORIGINAL_ENV };
    resetBudgets();
  });

  describe('MemoryBudgetStore', (): void => {
    it('should allow exactly the limit within the window', (): void => {
      const store = new MemoryBudgetStore(() => 0);
      const results: boolean[] = Array.from({ length: 4 }, () =>
        store.tryConsume('k', 3, 1_000),
      );

      expect(results).toEqual([true, true, true, false]);
    });

    it('should open a new window after the old one ends', (): void => {
      let now = 0;
      const store = new MemoryBudgetStore(() => now);

      store.tryConsume('k', 1, 1_000);
      expect(store.tryConsume('k', 1, 1_000)).toBe(false);

      now = 1_000;
      expect(store.tryConsume('k', 1, 1_000)).toBe(true);
    });

    it('should treat a zero limit as disabled', (): void => {
      const store = new MemoryBudgetStore(() => 0);

      expect(
        Array.from({ length: 100 }, () =>
          store.tryConsume('k', 0, 1_000),
        ).every(Boolean),
      ).toBe(true);
    });
  });

  describe('consumeBudget', (): void => {
    it('should read the limit from the environment', (): void => {
      process.env.EMAIL_RECIPIENT_DAILY_LIMIT = '2';

      expect(consumeBudget('emailRecipientDaily', 'a@test.com')).toBe(true);
      expect(consumeBudget('emailRecipientDaily', 'a@test.com')).toBe(true);
      expect(consumeBudget('emailRecipientDaily', 'a@test.com')).toBe(false);
      // Другой получатель — свой счётчик.
      expect(consumeBudget('emailRecipientDaily', 'b@test.com')).toBe(true);
    });
  });

  describe('consumeAll', (): void => {
    /**
     * Если один бюджет исчерпан, остальные не списываются: иначе
     * отказ по глобальному лимиту тратил бы личный бюджет клиента.
     */
    it('should not consume anything when one budget is exhausted', (): void => {
      process.env.EMAIL_GLOBAL_HOURLY_LIMIT = '1';
      process.env.EMAIL_RECIPIENT_DAILY_LIMIT = '5';

      expect(
        consumeAll([['emailGlobalHourly'], ['emailRecipientDaily', 'a']]),
      ).toBe(true);
      expect(
        consumeAll([['emailGlobalHourly'], ['emailRecipientDaily', 'b']]),
      ).toBe(false);

      // Получатель b не потерял ни одной единицы.
      process.env.EMAIL_GLOBAL_HOURLY_LIMIT = '0';
      for (let i = 0; i < 5; i += 1) {
        expect(consumeBudget('emailRecipientDaily', 'b')).toBe(true);
      }
      expect(hasBudget('emailRecipientDaily', 'b')).toBe(false);
    });
  });
});
