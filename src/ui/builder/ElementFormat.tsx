import { useEffect, useRef, useState } from 'react';
import {
  actionOf, lookOf, pictureOf, SCALINGS, setAction, setElement, setPicture, settingOf, SHAPE_LABELS, SHAPES, TURNS, elementText,
  type ElementAction, type ElementSetting,
} from '../../builder/elements';
import type { Literal, Report, Visual } from '../../report/types';
import { pickerTypes } from '../../app/native';
import { Button } from '../kit';
import { Check, Colour, NumberField, Section, type Edit } from './FormatTab';
import { PICTURE_ACCEPT, readPicture } from './readPicture';

const TURN_LABELS: Record<string, [string, string][]> = {
  arrow: [['0', 'Right'], ['90', 'Down'], ['180', 'Left'], ['270', 'Up']],
  triangle: [['0', 'Up'], ['90', 'Right'], ['180', 'Down'], ['270', 'Left']],
  line: [['0', 'Across'], ['90', 'Down']],
};

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <label className="odx-fmt__row">
      <span>{label}</span>
      <select className="odx-input odx-fmt__grow" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

/** A web address, kept when the field is left: half of one would be refused at every letter. */
function Address({ url, onCommit }: { url: string; onCommit: (url: string) => boolean }) {
  const [text, setText] = useState(url);
  useEffect(() => { setText(url); }, [url]);
  const commit = () => { if (text.trim() !== url) onCommit(text.trim()); };
  return (
    <input
      className="odx-input odx-fmt__grow" aria-label="Web address" placeholder="https://example.com" value={text} inputMode="url" autoComplete="off"
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}

function ActionSection({ visual, report, edit }: { visual: Visual; report: Report; edit: Edit }) {
  const a = actionOf(visual);
  const set = (next: ElementAction | null) => edit((r) => setAction(r, visual.name, next));
  const here = report.pages.find((p) => p.visuals.some((v) => v.name === visual.name))?.name;
  const start: Record<string, () => ElementAction | null> = {
    none: () => null, back: () => ({ type: 'back' }), clearSlicers: () => ({ type: 'clearSlicers' }), applySlicers: () => ({ type: 'applySlicers' }),
    bookmark: () => ({ type: 'bookmark', bookmark: report.bookmarks?.[0]?.name ?? '' }), web: () => ({ type: 'web', url: '' }),
    page: () => ({ type: 'page', page: (report.pages.find((p) => p.name !== here) ?? report.pages[0]).name }),
  };
  const gone = a?.type === 'page' && !report.pages.some((p) => p.name === a.page);
  const marks = report.bookmarks ?? [];
  const markGone = a?.type === 'bookmark' && !marks.some((b) => b.name === a.bookmark);
  return (
    <Section title="Action">
      <Choice
        label="On click" value={a?.type ?? 'none'} onChange={(v) => set(start[v]())}
        options={[['none', 'Nothing'], ['page', 'Go to a page'], ['back', 'Go back'], ['web', 'Open a web address'], ['clearSlicers', 'Clear all slicers'], ['applySlicers', 'Apply all slicers'],
          ...(marks.length > 0 || a?.type === 'bookmark' ? [['bookmark', 'Show a bookmark'] as [string, string]] : [])]}
      />
      {a?.type === 'page' && (
        <Choice
          label="Page" value={a.page} onChange={(page) => set({ type: 'page', page })}
          options={[...(gone ? [[a.page, 'Deleted page'] as [string, string]] : []), ...report.pages.map((p) => [p.name, p.displayName] as [string, string])]}
        />
      )}
      {a?.type === 'bookmark' && (
        <Choice
          label="Bookmark" value={a.bookmark} onChange={(bookmark) => set({ type: 'bookmark', bookmark })}
          options={[...(markGone ? [[a.bookmark, 'Deleted bookmark'] as [string, string]] : []), ...marks.map((b) => [b.name, b.displayName] as [string, string])]}
        />
      )}
      {a?.type === 'applySlicers' && <p className="odx-pane-hint">While this button is on the page, picks in its slicers wait until it is clicked.</p>}
      {a?.type === 'web' && <Address url={a.url} onCommit={(url) => set({ type: 'web', url })} />}
      {a && <p className="odx-pane-hint">While you edit, a click selects it. Ctrl+click tries the action, or choose it in its menu.</p>}
    </Section>
  );
}

/** What the Format tab shows for a shape, picture or button. */
export function ElementFormat({ visual, report, edit }: { visual: Visual; report: Report; edit: Edit }) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const v = visual.name;
  const set = (s: ElementSetting, value: Literal, merge = true) => edit((r) => setElement(r, v, s, value), merge ? { merge: `${s}:${v}` } : undefined);
  const chosen = (s: ElementSetting) => settingOf(visual, s) !== undefined;
  const colour = (label: string, s: ElementSetting, value: string) => (
    <Colour label={label} value={value} onChange={(c) => set(s, c)} onReset={chosen(s) ? () => set(s, null, false) : undefined} />
  );
  const action = <ActionSection visual={visual} report={report} edit={edit} />;
  if (visual.type === 'image') {
    const pick = async (f: File) => {
      setError(undefined);
      try {
        const { url } = await readPicture(f);
        edit((r) => setPicture(r, v, url));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    return (
      <>
        <Section title="Picture">
          <Button size="sm" onClick={() => file.current?.click()}>{pictureOf(visual) ? 'Change picture' : 'Choose a picture'}</Button>
          <input
            ref={file} type="file" hidden accept={pickerTypes(PICTURE_ACCEPT)} aria-label="Change picture file"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }}
          />
          {error && <div role="alert" className="odx-measure__error">{error}</div>}
          <Choice
            label="Scaling" value={String(settingOf(visual, 'imageScaling.imageScalingType') ?? 'Fit')} onChange={(x) => set('imageScaling.imageScalingType', x, false)}
            options={SCALINGS.map((x) => [x, x])}
          />
          <label className="odx-fmt__field">
            <span>Description</span>
            <input
              className="odx-input" value={String(settingOf(visual, 'general.altText') ?? '')} placeholder="Read out to people who can't see it"
              onChange={(e) => set('general.altText', e.target.value)}
            />
          </label>
        </Section>
        {action}
      </>
    );
  }
  const look = lookOf(visual, report.theme);
  const line = look.shape === 'line';
  return (
    <>
      <Section title="Shape">
        <Choice label="Shape" value={look.shape} onChange={(x) => set('shape.tileShape', x, false)} options={SHAPES.map((s) => [s, SHAPE_LABELS[s]])} />
        {TURNS.has(look.shape) && (
          <Choice
            label="Direction" value={String(line ? look.rotation % 180 : look.rotation)} onChange={(x) => set('shape.rotation', x, false)} options={TURN_LABELS[look.shape]}
          />
        )}
      </Section>
      {!line && (
        <Section title="Text">
          <textarea className="odx-input odx-fmt__textarea" aria-label="Text" rows={2} value={elementText(visual)} placeholder="Type the text to show" onChange={(e) => set('general.text', e.target.value)} />
          {colour('Text colour', 'text.fontColor', look.textColour)}
          <div className="odx-fmt__grid"><NumberField label="Text size" value={look.fontSize} onCommit={(n) => set('text.fontSize', n)} /></div>
          <Choice label="Align" value={look.align} onChange={(x) => set('text.horizontalAlignment', x, false)} options={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]} />
          <Check label="Bold text" checked={look.bold} onChange={(on) => set('text.bold', on, false)} />
        </Section>
      )}
      {!line && (
        <Section title="Fill">
          <Check label="Show fill" checked={look.fill !== undefined} onChange={(on) => set('fill.show', on, false)} />
          {look.fill !== undefined && colour('Fill colour', 'fill.fillColor', look.fill)}
          {look.fill !== undefined && <div className="odx-fmt__grid"><NumberField label="Transparency %" value={look.transparency} onCommit={(n) => set('fill.transparency', n)} /></div>}
        </Section>
      )}
      <Section title={line ? 'Line' : 'Outline'}>
        {!line && <Check label="Show outline" checked={look.line !== undefined} onChange={(on) => set('outline.show', on, false)} />}
        {look.line !== undefined && colour(line ? 'Line colour' : 'Outline colour', 'outline.lineColor', look.line)}
        {look.line !== undefined && <div className="odx-fmt__grid"><NumberField label={line ? 'Line width' : 'Outline width'} value={look.weight} onCommit={(n) => set('outline.weight', n)} /></div>}
      </Section>
      {action}
    </>
  );
}
