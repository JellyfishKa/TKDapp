import { useState } from 'react';

// Search and filters of «Спортсмены» and «Распределить по группам» outlive their screens for this app session.
const filterMemory: Record<string, unknown> = {};

/** 0.8.2: sign-out / federation change — the next user must not see the previous user's search and filters. */
export function resetTrainingFilters() { for (const key of Object.keys(filterMemory)) delete filterMemory[key]; }

/** useState that outlives the component for this app session; `override` (when given) wins over the memory. */
export function useRemembered<T>(key: string, fallback: T, override?: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    if (override !== undefined) { filterMemory[key] = override; return override; }
    return key in filterMemory ? filterMemory[key] as T : fallback;
  });
  return [value, (next: T) => { filterMemory[key] = next; setValue(next); }];
}

/**
 * True only on the first mount with this focus object (e.g. the route of «Открыть распределение по группам»):
 * returning to the same screen later starts from the remembered filters instead.
 */
export function useFreshFocus(key: string, focus: object | undefined): boolean {
  const [fresh] = useState(() => {
    if (!focus || filterMemory[key] === focus) return false;
    filterMemory[key] = focus; return true;
  });
  return fresh;
}
