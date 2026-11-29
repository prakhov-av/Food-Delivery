import { UUID } from 'node:crypto';
import { QdrantPayload } from './qdrant-payload';

/**
   * Определяет типизированную структуру «QdrantPoint», используемую при обмене данными между компонентами.
   */
export class QdrantPoint {
  id: UUID;
  vector: number[];
  payload: QdrantPayload;
}
