import { useState } from 'react';
import { deleteBookmark, moveBookmark, renameBookmark, setBookmarkOption } from '../../builder/bookmarks';
import type { Bookmark, Report } from '../../report/types';
import type { Edit } from '../builder/FormatTab';
import { ArrowDown, ArrowUp, BookmarkAdd, Pencil, RefreshCw, Trash2 } from '../icons';
import { Button, IconButton } from '../kit';

interface Props {
  report: Report;
  edit: Edit;
  onAdd: () => void;
  onShow: (b: Bookmark) => void;
  /** Keeps the page as it looks now under the bookmark. */
  onUpdate: (b: Bookmark) => void;
}

const OPTIONS: { id: 'data' | 'display' | 'currentPage'; label: string; title: string }[] = [
  { id: 'data', label: 'Data', title: 'Bring back what was picked in slicers and filters, and where charts were drilled to' },
  { id: 'display', label: 'Display', title: 'Bring back which visuals were shown and hidden' },
  { id: 'currentPage', label: 'Page', title: 'Go to the page it was made on' },
];

/** The report's bookmarks: click one to go back to how the page looked. */
export function BookmarksPane({ report, edit, onAdd, onShow, onUpdate }: Props) {
  const [open, setOpen] = useState<string>();
  const all = report.bookmarks ?? [];
  return (
    <div className="odx-viewpane">
      <Button size="sm" icon={<BookmarkAdd size={16} aria-hidden="true" />} onClick={onAdd}>Add bookmark</Button>
      {all.length === 0 && <p className="odx-pane-hint">A bookmark keeps the page as it looks now: what is picked, filtered and hidden. Click it later to come back, or give it to a button.</p>}
      <ul className="odx-selection">
        {all.map((b, i) => (
          <li key={b.name}>
            <div className="odx-selection__row">
              <button type="button" className="odx-selection__name" title={`Show ${b.displayName}`} onClick={() => onShow(b)}>{b.displayName}</button>
              <IconButton label={`Move ${b.displayName} up`} icon={<ArrowUp size={14} aria-hidden="true" />} disabled={i === 0} onClick={() => edit((r) => moveBookmark(r, b.name, -1))} />
              <IconButton label={`Move ${b.displayName} down`} icon={<ArrowDown size={14} aria-hidden="true" />} disabled={i === all.length - 1} onClick={() => edit((r) => moveBookmark(r, b.name, 1))} />
              <IconButton label={`Change ${b.displayName}`} icon={<Pencil size={14} aria-hidden="true" />} aria-expanded={open === b.name} onClick={() => setOpen(open === b.name ? undefined : b.name)} />
            </div>
            {open === b.name && (
              <div className="odx-viewpane__more">
                <NameField key={b.displayName} name={b.displayName} onCommit={(to) => edit((r) => renameBookmark(r, b.name, to))} />
                <div className="odx-viewpane__ticks" role="group" aria-label={`What ${b.displayName} brings back`}>
                  {OPTIONS.map((o) => (
                    <label key={o.id} title={o.title}>
                      <input type="checkbox" checked={b[o.id]} onChange={(e) => { const on = e.target.checked; edit((r) => setBookmarkOption(r, b.name, o.id, on)); }} />
                      {o.label}
                    </label>
                  ))}
                </div>
                <div className="odx-viewpane__ticks">
                  <Button size="sm" variant="subtle" icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => onUpdate(b)}>Update to this view</Button>
                  <Button size="sm" variant="subtle" icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => { edit((r) => deleteBookmark(r, b.name)); setOpen(undefined); }}>Delete</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function NameField({ name, onCommit }: { name: string; onCommit: (name: string) => boolean }) {
  const [text, setText] = useState(name);
  const commit = () => { if (text.trim() !== name && !onCommit(text)) setText(name); };
  return (
    <input
      className="odx-input" aria-label="Bookmark name" value={text} autoComplete="off" onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}
