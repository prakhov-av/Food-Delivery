/**
 * Определяет типизированную структуру «OpenAiRequest», используемую при обмене данными между компонентами.
 */
export class OpenAiRequest {
  model: string;
  input: string | string[];
  /** Потолок длины ответа в токенах. Только для генерации. */
  max_output_tokens?: number;
}
