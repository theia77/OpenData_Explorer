import { arrangeMobile, placeMobile, removeMobile } from '../../builder/mobile';
import type { Page, Visual } from '../../report/types';
import type { Edit } from '../builder/FormatTab';
import { Phone, Plus, X } from '../icons';
import { Button, IconButton } from '../kit';

/** The page's visuals, to put on its phone layout or take off it. */
export function MobilePane({ page, describe, edit, onSelect, onDone }: {
  page: Page; describe: (v: Visual) => string; edit: Edit; onSelect: (visual: string) => void; onDone: () => void;
}) {
  const all = page.visuals.filter((v) => v.type !== 'visualGroup' && (v.raw as { isHidden?: boolean } | null)?.isHidden !== true);
  const on = (v: Visual) => page.mobile?.[v.name] !== undefined;
  const list = (title: string, visuals: Visual[]) => visuals.length > 0 && (
    <section>
      <h3 className="odx-viewpane__title">{title}</h3>
      <ul className="odx-selection">
        {visuals.map((v) => {
          const name = describe(v);
          return (
            <li key={v.name} className="odx-selection__row">
              <button type="button" className="odx-selection__name" title={name} onClick={() => { if (!on(v)) edit((r) => placeMobile(r, page.name, v.name)); onSelect(v.name); }}>{name}</button>
              {on(v)
                ? <IconButton label={`Take ${name} off the phone layout`} icon={<X size={14} aria-hidden="true" />} onClick={() => edit((r) => removeMobile(r, page.name, v.name))} />
                : <IconButton label={`Put ${name} on the phone layout`} icon={<Plus size={14} aria-hidden="true" />} onClick={() => edit((r) => placeMobile(r, page.name, v.name))} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <div className="odx-viewpane">
      <p className="odx-pane-hint">Phones open this page in the layout you make here. Visuals left out still filter it.</p>
      <Button size="sm" icon={<Phone size={16} aria-hidden="true" />} disabled={all.length === 0} onClick={() => edit((r) => arrangeMobile(r, page.name))}>Arrange automatically</Button>
      {all.length === 0 && <p className="odx-pane-hint">This page has no visuals yet.</p>}
      {list('Not on the phone layout', all.filter((v) => !on(v)))}
      {list('On the phone layout', all.filter(on))}
      <Button size="sm" variant="subtle" onClick={onDone}>Back to the desktop layout</Button>
    </div>
  );
}
