import { isSlicer } from '../../builder/roles';
import { setSynced, setSyncVisible, syncRows } from '../../builder/sync';
import type { Report, Visual } from '../../report/types';
import type { Edit } from '../builder/FormatTab';

/** Which pages follow the selected slicer, and which of them show it. */
export function SyncPane({ report, visual, edit }: { report: Report; visual?: Visual; edit: Edit }) {
  if (!visual || !isSlicer(visual.type) || visual.roles.Values?.length !== 1) {
    return <div className="odx-viewpane"><p className="odx-pane-hint">Select a slicer that has a field to choose the pages that follow it.</p></div>;
  }
  const v = visual.name;
  return (
    <div className="odx-viewpane">
      <p className="odx-pane-hint">What is picked in this slicer also filters the pages ticked under Sync. Visible puts the slicer itself on the page.</p>
      <table className="odx-synctable">
        <thead><tr><th scope="col">Page</th><th scope="col">Sync</th><th scope="col">Visible</th></tr></thead>
        <tbody>
          {syncRows(report, v).map((p) => (
            <tr key={p.page}>
              <th scope="row">{p.displayName}</th>
              <td><input type="checkbox" aria-label={`Sync ${p.displayName}`} checked={p.synced} onChange={(e) => { const on = e.target.checked; edit((r) => setSynced(r, v, p.page, on)); }} /></td>
              <td>
                <input
                  type="checkbox" aria-label={`Visible on ${p.displayName}`} checked={p.visible} disabled={!p.own && !p.synced}
                  onChange={(e) => { const on = e.target.checked; edit((r) => setSyncVisible(r, v, p.page, on)); }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
