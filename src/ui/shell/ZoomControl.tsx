import { Maximize, Minus, Plus } from 'lucide-react';
import { IconButton } from '../kit';

export const ZOOM = { min: 25, max: 400, step: 10 };

interface Props {
  /** The size the page is drawn at. */
  percent: number;
  onZoom: (percent: number) => void;
  /** Back to fitting the whole page. */
  onFit: () => void;
}

/** Zoom out, a slider, zoom in, the percentage and "Fit to page", as along the bottom of Power BI Desktop. */
export function ZoomControl({ percent, onZoom, onFit }: Props) {
  const shown = Math.round(percent);
  const clamp = (v: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, v));
  /** The next multiple of the step, so 54% goes to 60% or 50%. */
  const down = clamp(Math.ceil(shown / ZOOM.step - 1) * ZOOM.step);
  const up = clamp(Math.floor(shown / ZOOM.step + 1) * ZOOM.step);
  return (
    <div className="odx-zoom" role="group" aria-label="Zoom controls">
      <IconButton label="Zoom out" icon={<Minus size={14} aria-hidden="true" />} disabled={shown <= ZOOM.min} onClick={() => onZoom(down)} />
      <input
        type="range" className="odx-zoom__slider" aria-label="Zoom" min={ZOOM.min} max={ZOOM.max} value={clamp(shown)}
        aria-valuetext={`${shown}%`} onChange={(e) => onZoom(Number(e.target.value))}
      />
      <IconButton label="Zoom in" icon={<Plus size={14} aria-hidden="true" />} disabled={shown >= ZOOM.max} onClick={() => onZoom(up)} />
      <span className="odx-zoom__value">{shown}%</span>
      <IconButton label="Fit to page" icon={<Maximize size={14} aria-hidden="true" />} onClick={onFit} />
    </div>
  );
}
