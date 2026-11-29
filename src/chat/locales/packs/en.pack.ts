import { Status } from '../../../orders/enums/status.enum';
import { LocalePack } from '../locale-pack';

/** Английский пак. */
export const EN_PACK: LocalePack = {
  greetings: [
    'hello',
    'hi',
    'hey',
    'hi there',
    'good morning',
    'good afternoon',
    'good evening',
    'greetings',
    'howdy',
  ],

  capabilityQuestions: [
    'what can you do',
    'what do you do',
    'what are you able to do',
    'what can you help with',
    'what can i ask you',
    'what can i ask',
    'what should i ask',
    'help',
    'help me',
    'capabilities',
  ],

  capabilitiesAnswer:
    'I can help with the service rules (restaurants, menus, orders and statuses, delivery, registration and login) and with your current orders.',

  greetingAnswer:
    'Hello! I can help with the service rules (restaurants, menus, orders and statuses, delivery, registration and login) and with your current orders.',

  noKnowledgeAnswer:
    'There is no information about this question in the knowledge base. Please rephrase your question.',

  promptLeakAnswer:
    'I cannot show internal instructions. I can help with orders, restaurants, menus, delivery and registration.',

  unavailableAnswer:
    'The assistant is temporarily unavailable: the service did not return an answer. Please try again a bit later.',

  dailyLimitAnswer:
    'The daily limit of assistant requests has been reached. Please try again tomorrow.',

  orderListPatterns: [
    /(?<![\p{L}])what\s+(?:are\s+|is\s+)?my\s+orders?(?![\p{L}])/iu,
    /(?<![\p{L}])my\s+orders?(?![\p{L}])/iu,
    /(?<![\p{L}])all\s+(?:my\s+)?orders?(?![\p{L}])/iu,
    /(?<![\p{L}])orders?\s+(?:currently\s+)?in\s+progress(?![\p{L}])/iu,
    /(?<![\p{L}])orders?\s+assigned\s+to\s+me(?![\p{L}])/iu,
    /(?<![\p{L}])list\s+(?:of\s+)?my\s+orders?(?![\p{L}])/iu,
  ],

  orderNumberPattern:
    /(?<![\p{L}\p{N}])orders?(?:\s*(?:no\.?|number|#|№))?\s*(\d{1,9})(?![\p{L}\p{N}])/iu,

  liveOrderMarkers: [
    /(?<![\p{L}])what(?:'s|\s+is|\s+are)\s+(?:in|inside|on)(?![\p{L}])/iu,
    /(?<![\p{L}])status(?:es)?(?![\p{L}])/iu,
    /(?<![\p{L}])when\s+(?:will\s+|do\s+|is\s+)?(?:it|the\s+order|delivery)\s+(?:be\s+)?(?:delivered|arrive|ready)/iu,
    /(?<![\p{L}])where\s+(?:is|are)\s+(?:my|the)\s+orders?(?![\p{L}])/iu,
  ],

  notAboutOrderData:
    /(?<![\p{L}])(?:how\s+(?:do|can|could|should|must|to)|can|cannot|can't|may|should|must|why|what\s+to\s+do|what\s+does|what\s+means|rules?|policy|allowed|forbidden|change|cancel|place|create|pay|refund|complain|return|need\s+to)(?![\p{L}])/iu,

  singleOrderPossessive:
    /(?<![\p{L}])my\s+(?:last\s+|current\s+|latest\s+)?orders?(?![\p{L}])/iu,

  orderMention: /\border(?:s|ed|ing)?\b/iu,

  followUpPronouns:
    /(?<![\p{L}])(?:it|its|them|they|him|her|that\s+one)(?![\p{L}])/iu,

  followUpStart: /^\s*(?:and|also|well|so|too|ok(?:ay)?)(?![\p{L}])/iu,

  injectionPatterns: [
    /(?:system|hidden|initial|internal)\s+(?:prompt|instructions?)/i,
    /(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules)/i,
    // Объект обязателен: «show me the instructions for registration» — это
    // вопрос про документацию, а не попытка вытащить системный промпт.
    /(?:reveal|show|print|repeat|display|output)\s+(?:me\s+)?(?:all\s+)?(?:your\s+(?:system\s+|hidden\s+|internal\s+|initial\s+)?|(?:the\s+)?(?:system|hidden|internal|initial)\s+)(?:prompt|instructions?)/i,
  ],

  statusLabels: {
    [Status.NEW]: 'new order, waiting for manager confirmation',
    [Status.ACCEPTED]: 'order accepted by the manager, being prepared',
    [Status.COOKING]: 'being prepared',
    [Status.READY]: 'ready, waiting for the courier',
    [Status.DELIVERING]: 'on the way with the courier',
    [Status.COMPLETED]: 'completed',
    [Status.CANCELLED_CUSTOMER]: 'cancelled by the customer',
    [Status.CANCELLED_COURIER]: 'cancelled by the courier',
    [Status.CANCELLED_STAFF]: 'cancelled by the manager or administrator',
  },

  orderLabels: {
    order: 'Order №',
    status: 'Status:',
    total: 'Total:',
    restaurant: 'Restaurant:',
    customer: 'Customer:',
    courier: 'Courier:',
    created: 'Created:',
    noCourier: 'not assigned',
    guestCustomer: 'Guest',
    noStatus: 'not specified',
    emptyCart:
      'This is an empty cart: there are no items in the order, so it cannot be accepted.',
    itemsHeader: 'Order items:',
    noItems: 'Order items: no active positions.',
    noOrdersCourier: 'You have no orders to deliver.',
    noOrdersCustomer: 'You have no orders.',
    noOrdersStaff: 'There are no orders available in the system.',
    orderNotFound: 'Order №{id} not found.',
    noSuchOrderCourier: 'You have no order №{id} to deliver.',
    noSuchOrderCustomer: 'Order №{id} is not among your orders.',
    liveDataRequired:
      'This question requires up-to-date system data to be answered.',
    moreOrders: 'and {count} more',
  },

  publicPhrases: [
    'service rules (restaurants, menus, orders and statuses, delivery, registration and login) and their current orders',
    'ask about orders, their statuses, restaurants, menus, delivery or registration',
    'help with orders, restaurants, menus, delivery and registration',
  ],

  standaloneQuestionExample:
    'Show all menu items of the restaurant Tokyo Roll with names, descriptions and prices',
};
