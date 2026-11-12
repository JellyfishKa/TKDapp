import { describe, expect, it } from 'vitest';
import { errorPlacement, gradeLine } from './gradeFormView';
import { buildGradeRecord } from './profileCommands';

describe('errorPlacement: the error shows next to the button that was pressed', () => {
  it('grade error goes under «Записать», not at the top', () => {
    expect(errorPlacement('Укажите дату аттестации', 'grade')).toEqual({ top: '', profile: '', grade: 'Укажите дату аттестации' });
  });
  it('profile error goes under «Сохранить»', () => {
    expect(errorPlacement('Нет изменений', 'profile')).toEqual({ top: '', profile: 'Нет изменений', grade: '' });
  });
  it('other errors (void, unknown source) stay at the top; no error shows nowhere', () => {
    expect(errorPlacement('Укажите причину отмены', 'other')).toEqual({ top: 'Укажите причину отмены', profile: '', grade: '' });
    expect(errorPlacement('', 'grade')).toEqual({ top: '', profile: '', grade: '' });
  });
  it('a grade pressed without a date really yields the message shown under the button', () => {
    const draft = buildGradeRecord(5, { grade: '6 гуп', examDate: '', dateUnknown: false, examiner: '', note: '' });
    expect(draft).toEqual({ ok: false, error: 'Укажите дату аттестации' });
  });
  it('ticking «Дата неизвестна» sends examDate null', () => {
    const draft = buildGradeRecord(5, { grade: '6 гуп', examDate: '', dateUnknown: true, examiner: '', note: '' });
    expect(draft).toMatchObject({ ok: true, payload: { examDate: null } });
  });
});

describe('gradeLine', () => {
  it('prints the date for a dated record', () => {
    expect(gradeLine('6 гуп', '2026-06-01')).toBe('6 гуп · 01.06.2026');
  });
  it('prints «дата неизвестна» instead of a trailing dot for a dateless record', () => {
    expect(gradeLine('6 гуп', '')).toBe('6 гуп · дата неизвестна');
    expect(gradeLine('6 гуп', null)).toBe('6 гуп · дата неизвестна');
  });
});
