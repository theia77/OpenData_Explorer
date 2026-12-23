import { useState } from 'react';
import type { Person } from '../../sync/live';
import { Button, Dialog } from '../kit';

const FACES = 3;
const CAN = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' };
const Face = ({ children }: { children: string }) => <span className="odx-avatar odx-here__face" aria-hidden="true">{children}</span>;
/** The first character of a name, in any script. */
const first = (name: string) => ([...name][0] ?? '?').toUpperCase();

/** In the header of a shared report: who else has it open now. Opens the list with names. */
export function OthersHere({ others }: { others: Person[] }) {
  const [open, setOpen] = useState(false);
  const label = others.length === 1 ? `${others[0].name} also has this report open` : `${others.length} other people have this report open`;
  const shown = others.length > FACES + 1 ? others.slice(0, FACES) : others;
  return (
    <>
      <button type="button" className="odx-btn odx-btn--subtle odx-here" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={label} title={label}>
        {shown.map((p) => <Face key={p.id}>{first(p.name)}</Face>)}
        {others.length > shown.length && <Face>{`+${others.length - shown.length}`}</Face>}
        <span className="odx-avatar odx-here__count" aria-hidden="true">{others.length}</span>
      </button>
      <Dialog open={open} title="Also here now" onClose={() => setOpen(false)} actions={<Button variant="primary" onClick={() => setOpen(false)}>Done</Button>}>
        <ul className="odx-share__list">
          {others.map((p) => (
            <li key={p.id}>
              <Face>{first(p.name)}</Face>
              <span className="odx-here__name">{p.name}</span>
              <span className="odx-profile__when">{CAN[p.role]}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
