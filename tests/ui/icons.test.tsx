// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import * as Icons from '../../src/ui/icons';
import { ICON_PATHS } from '../../src/ui/icons/fluent.generated';

const components = Object.entries(Icons).filter(([, v]) => typeof v === 'function') as [string, Icons.AppIcon][];

test('everyMappedIconHasAComponent', () => {
  expect(components.map(([n]) => n).sort()).toEqual(Object.keys(ICON_PATHS).sort());
});

test('smallIconsUseTheSixteenGridAndStayOutlines', () => {
  const { container } = render(<Icons.Save size={16} aria-hidden="true" />);
  const svg = container.querySelector('svg')!;
  expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.querySelector('.odx-icon__fill')).toBeNull();
});

test('largeIconsAreTwoToneUnlessAskedNotTo', () => {
  const { container, rerender } = render(<Icons.Save size={20} />);
  expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 20 20');
  expect(container.querySelectorAll('.odx-icon__fill').length).toBeGreaterThan(0);
  rerender(<Icons.Save size={20} duo={false} />);
  expect(container.querySelector('.odx-icon__fill')).toBeNull();
});

test('aLabelledIconIsAnImage', () => {
  const { getByRole } = render(<Icons.Info size={16} aria-label="About" />);
  expect(getByRole('img', { name: 'About' })).toBeTruthy();
});
