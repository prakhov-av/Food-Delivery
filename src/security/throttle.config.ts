import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { resolveIpTracker, resolveThrottleTracker } from './client-ip';

/**
 * Два счётчика лимитов:
 *  - default считает запросы по идентичности запроса (пользователь,
 *    гостевая сессия, устройство) — иначе все посетители сайта
 *    делили бы один счётчик и 429 получал бы кто угодно;
 *  - ip считает запросы по адресу клиента и служит страховкой
 *    от спама с одного адреса.
 *
 * Конфигурация вынесена в отдельный файл, чтобы её можно было
 * использовать и в приложении, и в тестах: тест проверяет те же
 * значения лимитов, что работают в бою, а не их копию.
 */
export const THROTTLE_OPTIONS: ThrottlerOptions[] = [
  {
    name: 'default',
    ttl: 60_000,
    limit: 120,
    getTracker: (request): string => resolveThrottleTracker(request as Request),
  },
  {
    name: 'ip',
    ttl: 60_000,
    limit: 120,
    getTracker: (request): string => resolveIpTracker(request as Request),
  },
];
