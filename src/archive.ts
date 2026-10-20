import { Entity, asText, entityName } from './types';

/**
 * Archived organisation rows (0.5.1): clubs, halls and groups carry `archivedAt` (snake_case tolerated); an archived
 * schedule slot is `active: false`. Archived rows stay in the snapshot for history but are hidden from working lists.
 */
export function isArchived(row: Entity | null | undefined): boolean {
  if (!row) return false;
  const at = row.archivedAt ?? row.archived_at;
  return asText(at).trim() !== '' || row.active === false;
}

/** Rows still in work (not archived). */
export function live<T extends Entity>(rows: T[] | undefined): T[] {
  return (rows || []).filter(row => !isArchived(row));
}

/** Name for history displays: archived rows are marked «(архив)». */
export function nameWithArchive(row: Entity): string {
  return isArchived(row) ? `${entityName(row)} (архив)` : entityName(row);
}
