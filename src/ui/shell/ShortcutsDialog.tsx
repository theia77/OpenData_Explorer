import { Button, Dialog } from '../kit';

const KEYS: [keys: string, does: string][] = [
  ['Ctrl+S', 'Save'], ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+C', 'Copy the selected visual'], ['Ctrl+X', 'Cut the selected visual'],
  ['Ctrl+V', 'Paste a visual on this page'], ['Arrow keys', 'Move the selected visual'], ['Delete', 'Delete the selected visual'], ['Escape', 'Let go of the selected visual'],
  ['F2', 'Rename the page, on its tab'], ['Alt+Q', 'Search for a command'], ['Ctrl+Enter', 'Run the query, in the SQL view'],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} title="Keyboard shortcuts" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <dl className="odx-keys">
        {KEYS.map(([k, does]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{does}</dd></div>)}
      </dl>
    </Dialog>
  );
}
