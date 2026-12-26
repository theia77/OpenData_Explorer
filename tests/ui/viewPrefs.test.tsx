// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useViewPrefs } from '../../src/ui/view/prefs';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DEFAULTS = { gridlines: false, snap: false, lock: false, ribbonCollapsed: false, pageView: 'page', simple: false };

function storage(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [['odx-view', initial]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } });
}

test('defaultsThenRemembersAChange', () => {
  storage();
  const first = renderHook(() => useViewPrefs());
  expect(first.result.current[0]).toEqual(DEFAULTS);
  act(() => first.result.current[1]({ gridlines: true, pageView: 'width', simple: false }));
  expect(first.result.current[0]).toEqual({ ...DEFAULTS, gridlines: true, pageView: 'width', simple: false });
  expect(renderHook(() => useViewPrefs()).result.current[0]).toEqual({ ...DEFAULTS, gridlines: true, pageView: 'width', simple: false });
});

test('ignoresStoredValuesThatMakeNoSense', () => {
  storage('{"gridlines":"yes","pageView":"huge","lock":true}');
  expect(renderHook(() => useViewPrefs()).result.current[0]).toEqual({ ...DEFAULTS, lock: true });
  cleanup();
  storage('not json');
  expect(renderHook(() => useViewPrefs()).result.current[0]).toEqual(DEFAULTS);
});

test('worksWhenStorageThrows', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
  const { result } = renderHook(() => useViewPrefs());
  act(() => result.current[1]({ snap: true }));
  expect(result.current[0].snap).toBe(true);
});
