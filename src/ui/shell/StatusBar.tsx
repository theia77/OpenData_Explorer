import type { ReactNode } from 'react';

interface Props {
  left: ReactNode;
  right?: ReactNode;
}

/** The 24px bar along the bottom of the window. */
export function StatusBar({ left, right }: Props) {
  return (
    <footer className="odx-statusbar">
      <span className="odx-statusbar__left">{left}</span>
      {right && <span className="odx-statusbar__right">{right}</span>}
    </footer>
  );
}
