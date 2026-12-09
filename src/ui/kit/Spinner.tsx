export function Spinner({ size = 16, label = 'Loading' }: { size?: number; label?: string }) {
  return <span className="odx-spinner" role="progressbar" aria-label={label} style={{ width: size, height: size }} />;
}
