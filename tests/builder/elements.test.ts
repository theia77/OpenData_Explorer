import { expect, test } from 'vitest';
import { paintFormat, pasteVisual } from '../../src/builder/clipboard';
import { actionOf, addElement, elementText, lookOf, pictureOf, readableOn, setAction, setElement, setPicture, webAddress } from '../../src/builder/elements';
import { setTheme, THEME_PRESETS } from '../../src/builder/format';
import { addVisual, changeType, newBuiltReport } from '../../src/builder/report';
import type { Report } from '../../src/report/types';

const DOT = 'data:image/png;base64,iVBORw0KGgo=';
const find = (r: Report, name: string) => r.pages.flatMap((p) => p.visuals).find((v) => v.name === name)!;

test('onlyWebAddressesOpen', () => {
  expect(webAddress('example.com/a')).toBe('https://example.com/a');
  expect(webAddress(' http://example.com ')).toBe('http://example.com/');
  expect(webAddress('localhost:3000')).toBe('https://localhost:3000/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'mailto:a@b.c', '', 'two words']) expect(webAddress(bad)).toBeUndefined();
});

test('anActionIsKeptAndABadAddressInAFileIsNotOpened', () => {
  const { report: r, visual: v } = addElement(newBuiltReport(), 'page1', { type: 'actionButton', settings: [['general.text', "It's"]], action: { type: 'page', page: 'page1' } });
  expect(elementText(find(r, v))).toBe("It's");
  expect(actionOf(find(r, v))).toEqual({ type: 'page', page: 'page1' });
  expect(actionOf(find(setAction(r, v, { type: 'web', url: 'example.com' }), v))).toEqual({ type: 'web', url: 'https://example.com/' });
  expect(actionOf(find(setAction(r, v, null), v))).toBeUndefined();
  expect(() => setAction(r, v, { type: 'web', url: 'javascript:alert(1)' })).toThrow('not a web address');
  const tampered = JSON.parse(JSON.stringify(setAction(r, v, { type: 'web', url: 'example.com' })).replace('https://example.com/', 'javascript:alert(1)')) as Report;
  expect(actionOf(find(tampered, v))).toEqual({ type: 'web', url: '' });
});

test('picturesComeOnlyFromTheReport', () => {
  const { report: r, visual: v } = addElement(newBuiltReport(), 'page1', { type: 'image', picture: DOT });
  expect(pictureOf(find(r, v))).toBe(DOT);
  expect(() => setPicture(r, v, 'https://example.com/a.png')).toThrow('not a picture');
  const tampered = JSON.parse(JSON.stringify(r).replace(DOT, 'https://example.com/a.png')) as Report;
  expect(pictureOf(find(tampered, v))).toBeUndefined();
});

test('coloursNobodyChoseFollowTheTheme', () => {
  const { report: r, visual: v } = addElement(newBuiltReport(), 'page1', { type: 'shape' });
  const night = setTheme(r, THEME_PRESETS.find((t) => t.id === 'night')!);
  expect(lookOf(find(night, v), night.theme)).toMatchObject({ fill: '#4EC3A5', textColour: '#000000' });
  const mine = setElement(night, v, 'fill.fillColor', '#112233');
  expect(lookOf(find(mine, v), mine.theme)).toMatchObject({ fill: '#112233', textColour: '#FFFFFF' });
  expect([readableOn('#FFFFFF'), readableOn('#000000')]).toEqual(['#000000', '#FFFFFF']);
  expect(() => setElement(r, v, 'outline.weight', 90)).toThrow('between 1 and 20');
  expect(() => setElement(r, v, 'shape.tileShape', 'star')).toThrow('not one of');
});

test('thePainterLeavesWordsPictureAndAction', () => {
  const a = addElement(newBuiltReport(), 'page1', { type: 'actionButton', settings: [['general.text', 'One'], ['fill.fillColor', '#AA0000']], action: { type: 'back' } });
  const b = addElement(a.report, 'page1', { type: 'actionButton', settings: [['general.text', 'Two']], action: { type: 'clearSlicers' } });
  const painted = find(paintFormat(b.report, find(b.report, a.visual), b.visual), b.visual);
  expect(elementText(painted)).toBe('Two');
  expect(actionOf(painted)).toEqual({ type: 'clearSlicers' });
  expect(lookOf(painted, b.report.theme).fill).toBe('#AA0000');
  const pasted = pasteVisual(b.report, 'page1', painted);
  expect(actionOf(find(pasted.report, pasted.visual))).toEqual({ type: 'clearSlicers' });
});

test('chartsAndElementsDoNotTurnIntoEachOther', () => {
  const e = addElement(newBuiltReport(), 'page1', { type: 'shape' });
  expect(() => changeType(e.report, e.visual, 'card')).toThrow("can't become");
  const c = addVisual(e.report, 'page1', 'card');
  expect(() => changeType(c.report, c.visual, 'image')).toThrow("can't become");
});
