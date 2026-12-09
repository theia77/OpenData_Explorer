import { PBIX_LAYOUT_ONLY_MESSAGE } from '../../project/pbix';

/** Shown in place of a whole visual that cannot be rendered exactly: never a partial or approximate visual. */
export function Placeholder({ reason }: { reason: string }) {
  return (
    <div
      className="visual-placeholder"
      role="note"
      style={{
        width: '100%', height: '100%', boxSizing: 'border-box', display: 'grid', placeItems: 'center', padding: 8,
        border: '1px dashed #B0B4BA', color: '#52514E', font: '9pt "Segoe UI", sans-serif', textAlign: 'center',
        overflow: 'hidden',
      }}
    >
      {reason === PBIX_LAYOUT_ONLY_MESSAGE ? reason : `Not supported yet: ${reason}`}
    </div>
  );
}

/** Shown while a visual's query runs. */
export function Spinner() {
  return (
    <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
      <div
        role="progressbar"
        aria-label="Loading"
        className="visual-spinner"
        style={{
          width: 18, height: 18, borderRadius: '50%', border: '2px solid #D0D4DA', borderTopColor: '#6A6F76',
          animation: 'odx-spin 0.8s linear infinite',
        }}
      />
    </div>
  );
}
