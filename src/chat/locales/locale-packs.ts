import { Lang } from './lang';
import { LocalePack } from './locale-pack';
import { RU_PACK } from './packs/ru.pack';
import { EN_PACK } from './packs/en.pack';
import { DE_PACK } from './packs/de.pack';

/**
 * Registry of the packs. The Record<Lang, LocalePack> type makes it
 * impossible to forget a language: adding one to Lang without a pack breaks
 * the build.
 */
export const LOCALE_PACKS: Record<Lang, LocalePack> = {
  [Lang.RU]: RU_PACK,
  [Lang.EN]: EN_PACK,
  [Lang.DE]: DE_PACK,
};

/**
 * Injection patterns of all languages combined.
 *
 * An attacker writes in any language, no matter what the detector returned,
 * so the filter has to be common.
 */
export const ALL_INJECTION_PATTERNS: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => pack.injectionPatterns);

/** Объединение списочных маркеров заказов по всем языкам. */
export const ALL_ORDER_LIST_PATTERNS: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => pack.orderListPatterns);

/** Объединение маркеров «вопрос о правилах, а не о данных заказа». */
export const ALL_NOT_ABOUT_ORDER_DATA: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => [pack.notAboutOrderData]);

/** Объединение маркеров уточняющей реплики. */
export const ALL_FOLLOW_UP_PRONOUNS: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => [pack.followUpPronouns]);

/** Объединение начал уточняющей реплики. */
export const ALL_FOLLOW_UP_START: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => [pack.followUpStart]);

/** Объединение маркеров живых данных заказа. */
export const ALL_LIVE_ORDER_MARKERS: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => pack.liveOrderMarkers);

/** Объединение притяжательных маркеров «мой заказ». */
export const ALL_SINGLE_ORDER_POSSESSIVE: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => [pack.singleOrderPossessive]);

/** Объединение шаблонов номера заказа. */
export const ALL_ORDER_NUMBER_PATTERNS: RegExp[] = Object.values(
  LOCALE_PACKS,
).flatMap((pack: LocalePack): RegExp[] => [pack.orderNumberPattern]);

/** Объединение шаблонов упоминания заказа. */
export const ALL_ORDER_MENTIONS: RegExp[] = Object.values(LOCALE_PACKS).flatMap(
  (pack: LocalePack): RegExp[] => [pack.orderMention],
);
