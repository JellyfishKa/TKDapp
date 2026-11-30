import type { Entity, Tab } from '../types';

export type AddCommand = (type: string, payload: Record<string, unknown>, entity?: Entity, onQueued?: (commandId: string) => void) => Promise<void>;
export type FormKind = 'lesson' | 'individualLesson' | 'competition' | 'camp' | 'performance' | 'result' | 'settlement';
/** Values a form starts with when it is opened from a list (same as the original setters before `setForm`). */
export type FormInit = { lessonDay?: string; performanceEntry?: string; performanceId?: string; placing?: string; award?: string; settlementCharge?: string; settlementAmount?: string };
export type OpenForm = (form: FormKind, init?: FormInit) => void;
export type SetTab = (tab: Tab) => void;
