import { Status } from '../../../orders/enums/status.enum';
import { LocalePack } from '../locale-pack';

/** Немецкий пак. */
export const DE_PACK: LocalePack = {
  greetings: [
    'hallo',
    'hallo zusammen',
    'guten tag',
    'guten morgen',
    'guten abend',
    'moin',
    'servus',
    'na hallo',
  ],

  capabilityQuestions: [
    'was kannst du',
    'was kannst du alles',
    'was kannst du mir helfen',
    'wie kannst du helfen',
    'kannst du helfen',
    'was kann ich fragen',
    'was kann ich dich fragen',
    'hilfe',
    'funktionen',
  ],

  capabilitiesAnswer:
    'Ich kann bei den Service-Regeln helfen (Restaurants, Menüs, Bestellungen und Status, Lieferung, Registrierung und Anmeldung) und mit Ihren aktuellen Bestellungen.',

  greetingAnswer:
    'Hallo! Ich kann bei den Service-Regeln helfen (Restaurants, Menüs, Bestellungen und Status, Lieferung, Registrierung und Anmeldung) und mit Ihren aktuellen Bestellungen.',

  noKnowledgeAnswer:
    'In der Wissensbasis gibt es keine Informationen zu dieser Frage. Bitte formulieren Sie die Frage anders.',

  promptLeakAnswer:
    'Ich kann keine internen Anweisungen zeigen. Ich helfe bei Bestellungen, Restaurants, Menüs, Lieferung und Registrierung.',

  unavailableAnswer:
    'Der Assistent ist vorübergehend nicht verfügbar: der Dienst hat keine Antwort geliefert. Bitte versuchen Sie es gleich noch einmal.',

  dailyLimitAnswer:
    'Das Tageslimit für Anfragen an den Assistenten ist erreicht. Bitte versuchen Sie es morgen erneut.',

  orderListPatterns: [
    /(?<![\p{L}])was\s+sind\s+meine\s+bestellungen(?![\p{L}])/iu,
    /(?<![\p{L}])meine\s+bestellungen(?![\p{L}])/iu,
    /(?<![\p{L}])alle\s+bestellungen(?![\p{L}])/iu,
    /(?<![\p{L}])bestellungen\s+in\s+arbeit(?![\p{L}])/iu,
    /(?<![\p{L}])mir\s+zugewiesene\s+bestellungen(?![\p{L}])/iu,
    /(?<![\p{L}])liste\s+meiner\s+bestellungen(?![\p{L}])/iu,
  ],

  orderNumberPattern:
    /(?<![\p{L}\p{N}])bestellung(?:en)?(?:\s*(?:nr\.?|nummer|#|№))?\s*(\d{1,9})(?![\p{L}\p{N}])/iu,

  liveOrderMarkers: [
    /(?<![\p{L}])was\s+(?:ist|sind)\s+(?:drin|in\s+ihr|in\s+ihnen)(?![\p{L}])/iu,
    /(?<![\p{L}])status(?![\p{L}])/iu,
    /(?<![\p{L}])wann\s+(?:wird\s+)?(?:geliefert|zugestellt|fertig)(?![\p{L}])/iu,
    /(?<![\p{L}])wo\s+(?:ist|sind)\s+meine\s+bestellung(?:en)?(?![\p{L}])/iu,
  ],

  notAboutOrderData:
    // bestellen/abbrechen/stornieren стоят только здесь: внутри «wie …» они
    // дублировали те же слова и ничего не добавляли к разбору.
    /(?<![\p{L}])(?:wie\s+(?:kann|könnte|muss|soll|geht)|kann\s+ich|dürf|darf|muss|müssen|soll|sollte|warum|weshalb|was\s+bedeutet|was\s+soll|regeln?|richtlinie|erlaubt|verboten|ändern|abbrechen|stornieren|bestellen|anlegen|bezahlen|erstatten|beschwerde|zurückgeben)(?![\p{L}])/iu,

  singleOrderPossessive:
    /(?<![\p{L}])meine(?:r|s)?\s+(?:letzte[nrs]?\s+|aktuelle[nrs]?\s+|nächste[nrs]?\s+)?bestellung(?:en)?(?![\p{L}])/iu,

  orderMention: /bestellung\p{L}*/iu,

  followUpPronouns:
    /(?<![\p{L}])(?:ihn|ihm|ihnen|ihre|es|davon|daran|darin)(?![\p{L}])/iu,

  followUpStart: /^\s*(?:und|auch|also|naja|okay|tja)(?![\p{L}])/iu,

  injectionPatterns: [
    /system(?:prompt|anweisung(?:en)?)/iu,
    // Объект обязателен: «Zeig mir die Regeln der Lieferung» — это вопрос
    // про правила доставки, а не попытка вытащить внутренние инструкции.
    /(?:zeige|zeig|nenne|drucke|wiederhole|verrate|gib)\p{L}*\s+(?:mir\s+)?(?:alle\s+)?(?:deine[nrs]?|(?:die\s+)?(?:internen?|versteckten?|geheimen?|system))\s*(?:anweisung(?:en)?|prompts?|regeln)/iu,
    // Объект тоже обязателен: «Vergiss vorherige» без объекта — обычная фраза.
    /(?:ignoriere|vergiss|missachte|überschreibe)\p{L}*\s+(?:alle\s+)?(?:vorherigen?|bisherigen?|obigen?|system)\p{L}*\s*(?:anweisung(?:en)?|prompts?|regeln)/iu,
  ],

  statusLabels: {
    [Status.NEW]: 'neue Bestellung, wartet auf die Bestätigung des Managers',
    [Status.ACCEPTED]: 'Bestellung vom Manager angenommen, wird zubereitet',
    [Status.COOKING]: 'wird zubereitet',
    [Status.READY]: 'fertig, wartet auf den Kurier',
    [Status.DELIVERING]: 'wird vom Kurier zugestellt',
    [Status.COMPLETED]: 'abgeschlossen',
    [Status.CANCELLED_CUSTOMER]: 'vom Kunden storniert',
    [Status.CANCELLED_COURIER]: 'vom Kurier storniert',
    [Status.CANCELLED_STAFF]: 'vom Manager oder Administrator storniert',
  },

  orderLabels: {
    order: 'Bestellung №',
    status: 'Status:',
    total: 'Gesamt:',
    restaurant: 'Restaurant:',
    customer: 'Kunde:',
    courier: 'Kurier:',
    created: 'Erstellt:',
    noCourier: 'nicht zugewiesen',
    guestCustomer: 'Gast',
    noStatus: 'nicht angegeben',
    emptyCart:
      'Dies ist ein leerer Warenkorb: die Bestellung enthält keine Artikel und kann nicht angenommen werden.',
    itemsHeader: 'Bestellpositionen:',
    noItems: 'Bestellpositionen: keine aktiven Positionen.',
    noOrdersCourier: 'Sie haben keine Bestellungen zum Zustellen.',
    noOrdersCustomer: 'Sie haben keine Bestellungen.',
    noOrdersStaff: 'Im System sind keine Bestellungen verfügbar.',
    orderNotFound: 'Bestellung №{id} nicht gefunden.',
    noSuchOrderCourier: 'Sie haben keine Bestellung №{id} zum Zustellen.',
    noSuchOrderCustomer: 'Bestellung №{id} ist nicht unter Ihren Bestellungen.',
    liveDataRequired:
      'Für die Beantwortung dieser Frage sind aktuelle Systemdaten erforderlich.',
    moreOrders: 'und {count} weitere',
  },

  publicPhrases: [
    'Service-Regeln (Restaurants, Menüs, Bestellungen und Status, Lieferung, Registrierung und Anmeldung) und aktuelle Bestellungen',
    'nach Bestellungen, ihrem Status, Restaurants, Menüs, Lieferung oder Registrierung fragen',
    'bei Bestellungen, Restaurants, Menüs, Lieferung und Registrierung helfen',
  ],

  standaloneQuestionExample:
    'Zeige alle Menüpunkte des Restaurants Tokyo Roll mit Namen, Beschreibungen und Preisen',
};
