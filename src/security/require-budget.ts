import { HttpException, HttpStatus } from '@nestjs/common';
import { BudgetName, consumeAll } from './budgets';

/**
 * Списывает бюджеты операции или отвечает 429.
 *
 * Ответ одинаковый для любого исчерпанного бюджета: клиенту не нужно
 * знать, какой именно лимит сработал, а атакующему это подсказка.
 */
export function requireBudgets(
  entries: ReadonlyArray<readonly [BudgetName, string?]>,
): void {
  if (!consumeAll(entries)) {
    throw tooManyRequests();
  }
}

/** Ответ 429 с тем же текстом, что и у остальных лимитов. */
export function tooManyRequests(): HttpException {
  return new HttpException(
    'Too many requests, try again later',
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
