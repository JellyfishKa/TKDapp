import type { Parent } from '../types';

/** The server accepts at most 6 parents of a family (mirrors buildParentsSet). */
export const MAX_PARENTS = 6;

export const canAddParent = (list: Parent[]) => list.length < MAX_PARENTS;
export const addParent = (list: Parent[]): Parent[] => canAddParent(list) ? [...list, { fullName: '', phone: '', email: '' }] : list;
/** The last parent cannot be removed. */
export const removeParent = (list: Parent[], index: number): Parent[] => list.length <= 1 ? list : list.filter((_, i) => i !== index);
/** Parent #1 is the one used where one contact is needed (documents). */
export const moveToFirst = (list: Parent[], index: number): Parent[] => index <= 0 || index >= list.length ? list : [list[index], ...list.filter((_, i) => i !== index)];
export const updateParent = (list: Parent[], index: number, field: keyof Parent, value: string): Parent[] => list.map((item, i) => i === index ? { ...item, [field]: value } : item);

/** Which buttons a row shows: nothing for a read-only role; «Удалить» only while 2+ parents; «Сделать первым» on rows 2+. */
export function rowActions(editor: boolean, count: number, index: number) {
  return { canRemove: editor && count > 1, canMoveFirst: editor && index > 0 };
}
