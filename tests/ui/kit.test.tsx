// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Banner, Button, Dialog, IconButton, Menu, ThemeMenu, applySavedTheme, confirmDialog } from '../../src/ui/kit';

// Node's own experimental localStorage shadows jsdom's in some runtimes, so tests bring their own.
function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: vi.fn((k: string) => m.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { m.set(k, v); }),
  };
}
let storage = fakeStorage();
beforeEach(() => { storage = fakeStorage(); vi.stubGlobal('localStorage', storage); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete document.documentElement.dataset.theme; delete document.documentElement.dataset.accent; });

test('buttonBusyDisablesAndShowsSpinner', () => {
  const onClick = vi.fn();
  render(<Button busy onClick={onClick}>Save</Button>);
  const btn = screen.getByRole('button', { name: /save/i });
  expect((btn as HTMLButtonElement).disabled).toBe(true);
  expect(btn.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('progressbar')).toBeTruthy();
  fireEvent.click(btn);
  expect(onClick).not.toHaveBeenCalled();
});

test('iconButtonHasAccessibleName', () => {
  const { rerender } = render(<IconButton label="Close" icon={<span />} />);
  const btn = screen.getByRole('button', { name: 'Close' });
  expect(btn.getAttribute('title')).toBe('Close');
  expect(btn.hasAttribute('aria-pressed')).toBe(false);
  rerender(<IconButton label="Close" icon={<span />} pressed />);
  expect(screen.getByRole('button', { name: 'Close' }).getAttribute('aria-pressed')).toBe('true');
});

test('menuArrowKeysAndEscapeReturnFocus', async () => {
  const picked = vi.fn();
  render(
    <>
      <Menu
        trigger={({ toggle, ref, open }) => <button ref={ref} aria-expanded={open} onClick={toggle}>More</button>}
        items={[{ label: 'One', onSelect: picked }, { label: 'Two', onSelect: () => {} }]}
      />
      <button>outside</button>
    </>,
  );
  const trigger = screen.getByRole('button', { name: 'More' });
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(trigger);
  expect(screen.getByRole('menu')).toBeTruthy();
  const items = screen.getAllByRole('menuitem');
  expect(items).toHaveLength(2);
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[1]);
  fireEvent.keyDown(items[1], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0], { key: 'ArrowUp' });
  expect(document.activeElement).toBe(items[1]);
  fireEvent.keyDown(items[1], { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getAllByRole('menuitem')[0], { key: 'Enter' });
  expect(picked).toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();

  fireEvent.click(trigger);
  fireEvent.mouseDown(screen.getByRole('button', { name: 'outside' }));
  expect(screen.queryByRole('menu')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test('dialogTrapsFocusAndEscapeCloses', () => {
  const onClose = vi.fn();
  function Host({ open }: { open: boolean }) {
    return (
      <>
        <button>opener</button>
        <Dialog open={open} title="Remove file" onClose={onClose} actions={<><button>Cancel</button><button>Remove</button></>}>
          <p>Are you sure?</p>
        </Dialog>
      </>
    );
  }
  const { rerender } = render(<Host open={false} />);
  const opener = screen.getByRole('button', { name: 'opener' });
  opener.focus();
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(<Host open />);
  const dlg = screen.getByRole('dialog', { name: 'Remove file' });
  expect(dlg.getAttribute('aria-modal')).toBe('true');
  expect(dlg.contains(document.activeElement)).toBe(true);
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  const remove = screen.getByRole('button', { name: 'Remove' });
  remove.focus();
  fireEvent.keyDown(remove, { key: 'Tab' });
  expect(dlg.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(remove);
  cancel.focus();
  fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
  expect(dlg.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(dlg, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
  rerender(<Host open={false} />);
  expect(document.activeElement).toBe(opener);
});

test('dialogNotDismissibleIgnoresEscape', () => {
  const onClose = vi.fn();
  render(<Dialog open title="Busy" onClose={onClose} dismissible={false}><p>x</p></Dialog>);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
});

test('dialogBackdropMouseDownCannotMoveFocusOut', () => {
  const onClose = vi.fn();
  const { rerender } = render(<Dialog open title="Busy" onClose={onClose} dismissible={false}><p>x</p></Dialog>);
  const dlg = screen.getByRole('dialog');
  const backdrop = dlg.parentElement as HTMLElement;
  // fireEvent returns false when the default action (moving focus) was prevented.
  expect(fireEvent.mouseDown(backdrop)).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  // A press inside the dialog still behaves normally.
  expect(fireEvent.mouseDown(dlg)).toBe(true);
  rerender(<Dialog open title="Busy" onClose={onClose}><p>x</p></Dialog>);
  expect(fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement)).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('confirmDialogResolvesTrueOnConfirmFalseOnCancel', async () => {
  let p = confirmDialog('Remove this file?', { confirmLabel: 'Remove' });
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  expect(await p).toBe(true);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  p = confirmDialog('Remove this file?');
  expect(await screen.findByText('Remove this file?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await p).toBe(false);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  p = confirmDialog('Again?');
  await screen.findByRole('dialog');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(await p).toBe(false);
});

test('bannerErrorUsesAlertRole', () => {
  const onDismiss = vi.fn();
  const { rerender } = render(<Banner tone="error" title="Could not open" onDismiss={onDismiss}>Bad file</Banner>);
  expect(screen.getByRole('alert').textContent).toContain('Bad file');
  fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
  expect(onDismiss).toHaveBeenCalled();
  rerender(<Banner tone="info">Heads up</Banner>);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Heads up');
});

const openThemeMenu = () => fireEvent.click(screen.getByRole('button', { name: /^Theme:/ }));
const pick = (name: string) => fireEvent.click(screen.getByRole('menuitemradio', { name }));

test('themeMenuChoosesAndPersistsTheMode', () => {
  render(<ThemeMenu />);
  expect(document.documentElement.dataset.theme).toBeUndefined();
  openThemeMenu();
  expect(screen.getByRole('menuitemradio', { name: 'Match system' }).getAttribute('aria-checked')).toBe('true');
  pick('Light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(storage.getItem('odx-theme')).toBe('light');
  expect(screen.queryByRole('menu')).toBeNull();
  openThemeMenu();
  pick('Dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(storage.getItem('odx-theme')).toBe('dark');
  openThemeMenu();
  pick('Match system');
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(storage.getItem('odx-theme')).toBe('system');
});

test('themeMenuChoosesAndPersistsTheAccent', () => {
  render(<ThemeMenu />);
  openThemeMenu();
  expect(screen.getByText('Accent colour')).toBeTruthy();
  expect(screen.getByRole('menuitemradio', { name: 'Teal' }).getAttribute('aria-checked')).toBe('true');
  pick('Orange');
  expect(document.documentElement.dataset.accent).toBe('orange');
  expect(storage.getItem('odx-accent')).toBe('orange');
  openThemeMenu();
  pick('Teal');
  expect(document.documentElement.dataset.accent).toBeUndefined();
});

test('themeMenuRestoresSavedChoiceAndSurvivesStorageErrors', () => {
  storage.setItem('odx-theme', 'dark');
  storage.setItem('odx-accent', 'green');
  render(<ThemeMenu />);
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.documentElement.dataset.accent).toBe('green');
  cleanup();
  delete document.documentElement.dataset.theme;
  storage.getItem.mockImplementation(() => { throw new Error('denied'); });
  storage.setItem.mockImplementation(() => { throw new Error('denied'); });
  render(<ThemeMenu />);
  act(() => { openThemeMenu(); });
  act(() => { pick('Light'); });
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('applySavedThemeSetsThemeBeforeRender', () => {
  storage.setItem('odx-theme', 'dark');
  applySavedTheme();
  expect(document.documentElement.dataset.theme).toBe('dark');
  storage.setItem('odx-theme', 'system');
  storage.setItem('odx-accent', 'amber');
  applySavedTheme();
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(document.documentElement.dataset.accent).toBe('amber');
  storage.setItem('odx-accent', 'purple');
  applySavedTheme();
  expect(document.documentElement.dataset.accent).toBeUndefined();
  storage.getItem.mockImplementation(() => { throw new Error('denied'); });
  expect(() => applySavedTheme()).not.toThrow();
});
