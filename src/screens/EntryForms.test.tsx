import React from 'react';
import { expect, it, vi } from 'vitest';
import { EntryForms } from './EntryForms';
import type { AddCommand } from './shared';

// Use the form's own handlers and React elements without loading a phone simulator.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0 }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.index++;
    if (!(index in hooks.slots)) hooks.slots[index] = initial;
    return [hooks.slots[index], (next: unknown) => { hooks.slots[index] = next; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.index++;
    return hooks.slots[index] ??= { current: initial };
  },
  useEffect: () => {},
}));
vi.mock('react-native', () => ({ Modal: 'Modal', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', Text: 'Text', View: 'View', Platform: { OS: 'android' } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('../ui', async () => ({ ...await import('../ui/format'), Button: 'Button', Chips: 'Chips', Field: 'Field', ScreenHeader: 'ScreenHeader', space: { l: 16 },
  makeStyles: () => () => ({}), useBlockStyles: () => ({}),
}));

type Control = { children?: React.ReactNode; value?: string; label?: string; title?: string; disabled?: boolean; onPress?: () => Promise<void>; onChangeText?: (next: string) => void };
function find(tree: React.ReactNode, label: string): Control | undefined {
  for (const child of React.Children.toArray(tree)) {
    if (!React.isValidElement<Control>(child)) continue;
    if (child.props.title === label || child.props.label === label) return child.props;
    const nested = find(child.props.children, label);
    if (nested) return nested;
  }
}

it('retains a tournament after a failed local save and opens it once a retry finishes', async () => {
  const add = vi.fn<AddCommand>();
  const close = vi.fn();
  const open = vi.fn();
  const render = () => {
    hooks.index = 0;
    return EntryForms({ form: 'competition', openCount: 1, init: {}, onClose: close, collections: {}, selectedClubId: 1, role: 'federation_admin',
      groupRoster: [], onSelectGroup: vi.fn(), add, onLessonQueued: vi.fn(), onEventQueued: open });
  };
  const control = (label: string) => {
    const result = find(render(), label);
    if (!result) throw new Error('Control absent: ' + label);
    return result;
  };
  control('Название').onChangeText!('Проверочный турнир');
  control('Дата начала').onChangeText!('30112026');
  add.mockRejectedValueOnce(new Error('Не удалось записать'));
  await control('Сохранить').onPress!();
  expect(close).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(control('Название').value).toBe('Проверочный турнир');
  expect(control('Дата начала').value).toBe('30.11.2026');

  let finish!: () => void;
  add.mockImplementationOnce(async (_type, _data, _entity, queued) => {
    queued!('retry');
    await new Promise<void>(resolve => { finish = resolve; });
  });
  const submit = control('Сохранить').onPress!;
  const saving = submit();
  await submit();
  expect(add).toHaveBeenCalledTimes(2);
  expect(control('Сохраняем…').disabled).toBe(true);
  expect(control('Отмена').disabled).toBe(true);
  expect(close).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  finish();
  await saving;
  expect(close).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledWith('local:retry', 'competition');
});
