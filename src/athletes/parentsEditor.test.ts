import { describe, expect, it } from 'vitest';
import { addParent, canAddParent, moveToFirst, removeParent, rowActions, updateParent } from './parentsEditor';
import { buildParentsSet } from './athleteForm';

const p = (fullName: string, phone = '', email = '') => ({ fullName, phone, email });
const family = { id: 7, version: 3, representativeName: 'Иванова Мария', phone: '+7 900 111-22-33' };

describe('parentsEditor', () => {
  it('addParent appends an empty row; up to 6', () => {
    const list = addParent([p('Иванова Мария')]);
    expect(list).toEqual([p('Иванова Мария'), p('')]);
    expect(canAddParent(list)).toBe(true);
    expect(canAddParent(Array.from({ length: 6 }, () => p('x')))).toBe(false);
    expect(addParent(Array.from({ length: 6 }, () => p('x')))).toHaveLength(6);
  });
  it('removeParent never removes the last one', () => {
    expect(removeParent([p('A'), p('B')], 0)).toEqual([p('B')]);
    expect(removeParent([p('A')], 0)).toEqual([p('A')]);
  });
  it('moveToFirst moves a row to the top, keeping the others in order', () => {
    expect(moveToFirst([p('A'), p('B'), p('C')], 2).map(x => x.fullName)).toEqual(['C', 'A', 'B']);
    expect(moveToFirst([p('A'), p('B')], 0).map(x => x.fullName)).toEqual(['A', 'B']);
  });
  it('updateParent changes one field of one row', () => {
    expect(updateParent([p('A'), p('B')], 1, 'phone', '123')).toEqual([p('A'), p('B', '123')]);
  });
  it('rowActions: delete hidden with one parent, «Сделать первым» only on rows 2+, nothing for read-only', () => {
    expect(rowActions(true, 1, 0)).toEqual({ canRemove: false, canMoveFirst: false });
    expect(rowActions(true, 2, 0)).toEqual({ canRemove: true, canMoveFirst: false });
    expect(rowActions(true, 2, 1)).toEqual({ canRemove: true, canMoveFirst: true });
    expect(rowActions(false, 3, 2)).toEqual({ canRemove: false, canMoveFirst: false });
  });
  it('adding a second parent gives the command payload with both', () => {
    const list = updateParent(updateParent(addParent([p('Иванова Мария', '+7 900 111-22-33')]), 1, 'fullName', 'Иванов Олег'), 1, 'phone', '+7 900 444-55-66');
    expect(buildParentsSet(family, list)).toMatchObject({ ok: true, type: 'family.parents.set', payload: { familyId: 7, parents: [
      p('Иванова Мария', '+7 900 111-22-33'), p('Иванов Олег', '+7 900 444-55-66')] } });
  });
});
