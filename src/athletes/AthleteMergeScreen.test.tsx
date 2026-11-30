import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PREVIEW } from './mergeFixtures';

// Exercise the screen's event handlers and rerenders without a native renderer.
const h = vi.hoisted(() => ({
  state: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0,
  submit: vi.fn(), done: vi.fn(),
}));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = h.stateIndex++;
    if (!(index in h.state)) h.state[index] = typeof initial === 'function' ? initial() : initial;
    return [h.state[index], (value: unknown) => { h.state[index] = typeof value === 'function' ? value(h.state[index]) : value; }];
  },
  useRef: (initial: unknown) => {
    const index = h.refIndex++;
    if (!(index in h.refs)) h.refs[index] = { current: initial };
    return h.refs[index];
  },
  useEffect: () => {}, useCallback: (callback: unknown) => callback,
}));
vi.mock('react-native', () => ({ ScrollView: 'ScrollView', Text: 'Text', View: 'View' }));
vi.mock('../api', () => ({ fetchMergePreview: vi.fn(), fetchMergeReview: vi.fn(), resolveMergeReview: vi.fn(), submitMerge: h.submit }));
vi.mock('../security/session', () => ({ callWithSession: (run: (base: string, token: string) => unknown) => run('https://example.org', 'token') }));
vi.mock('../ui', () => ({ Notice: 'Notice', ScreenHeader: 'ScreenHeader' }));
vi.mock('./athleteUi', () => ({ Btn: 'Btn', Chip: 'Chip', Section: 'Section', useUi: () => ({}),
  confirmAction: (_title: string, _message: string, _confirm: string, action: () => void) => action(),
}));

import { AthleteMergeScreen } from './AthleteMergeScreen';

function render() {
  h.stateIndex = 0; h.refIndex = 0;
  return AthleteMergeScreen({ pairId: PREVIEW.pairId, accent: '#0055aa', onDone: h.done, onBack: vi.fn() });
}
function find(tree: React.ReactNode, testID: string): React.ReactElement<Record<string, unknown>> | undefined {
  for (const child of React.Children.toArray(tree)) {
    if (!React.isValidElement<Record<string, unknown>>(child)) continue;
    if (child.props.testID === testID) return child;
    const nested = find(child.props.children as React.ReactNode, testID);
    if (nested) return nested;
  }
}
function press(tree: React.ReactNode, testID: string) {
  const button = find(tree, testID);
  if (!button) throw new Error('Button absent: ' + testID);
  expect(button.props.disabled).not.toBe(true);
  (button.props.onPress as () => void)();
}
beforeEach(() => {
  h.state = [PREVIEW, false]; h.refs = []; vi.clearAllMocks();
  h.submit.mockResolvedValue({ status: 'merged', keptId: '12', mergeId: '123' });
});

it('retries the snapshot after a confirmed merge without submitting the merge again', async () => {
  h.done.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce(undefined);
  press(render(), 'merge-submit');
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(find(render(), 'merge-refresh')).toBeDefined());
  expect(find(render(), 'merge-submit')).toBeUndefined();
  press(render(), 'merge-refresh');
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledTimes(2));
  expect(h.submit).toHaveBeenCalledOnce();
  expect(h.done).toHaveBeenLastCalledWith({ status: 'merged', keptId: '12', mergeId: '123' });
});

it('keeps the merge action busy until the fresh snapshot is accepted', async () => {
  let release!: () => void;
  h.done.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  press(render(), 'merge-submit');
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledOnce());
  expect(find(render(), 'merge-submit')).toBeUndefined();
  expect(find(render(), 'merge-refresh')).toBeUndefined();
  expect(h.submit).toHaveBeenCalledOnce();
  release();
});

it('requires a new comparison after the server reports changed entry data', async () => {
  h.submit.mockRejectedValueOnce(Object.assign(new Error('Заявки изменились. Обновите данные.'), { status: 409 }));
  press(render(), 'merge-submit');
  await vi.waitFor(() => expect(find(render(), 'merge-refresh-preview')).toBeDefined());
  expect(find(render(), 'merge-submit')?.props.disabled).toBe(true);
  expect(h.done).not.toHaveBeenCalled();
});
it('requires a separate approval for the current family scope and sends its token', async () => {
  h.state = [{ ...PREVIEW, familyScope: { children: ['Сестра'], count: 1, token: 'reviewed-scope' } }, false];
  expect(find(render(), 'merge-submit')?.props.disabled).toBe(true);
  press(render(), 'merge-family-access-approve');
  press(render(), 'merge-submit');
  await vi.waitFor(() => expect(h.submit).toHaveBeenCalledOnce());
  expect(h.submit.mock.calls[0][2].familyScopeToken).toBe('reviewed-scope');
});

it('does not allow a shared login phone or an unauthorised sibling scope to submit', () => {
  for (const block of [{ familyContactProblem: 'Совпали телефоны' }, { familyScope: { token: null, children: [], count: 1 } }]) {
    h.state = [{ ...PREVIEW, ...block }, false];
    const tree = render();
    expect(find(tree, 'merge-submit')?.props.disabled).toBe(true);
    expect(find(tree, 'merge-family-access-approve')).toBeUndefined();
  }
});
