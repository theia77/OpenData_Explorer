import type { AppIcon, IconProps } from '../icons';

/** Icons Fluent has no drawing for, in its manner: outlines on a 20 unit grid, tinted from 20px up. */
type Box = [x: number, y: number, width: number, height: number, tinted?: boolean];

function make(name: string, boxes: Box[], line?: string): AppIcon {
  function Icon({ size = 20, duo = size >= 20, className, style, strokeWidth: _w, ...aria }: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor"
        strokeLinejoin="round" strokeLinecap="round" className={['odx-icon', className].filter(Boolean).join(' ')} style={style}
        focusable="false" role={aria['aria-label'] ? 'img' : undefined} {...aria}
      >
        {boxes.map(([x, y, width, height, tinted], i) => (
          <rect key={i} x={x} y={y} width={width} height={height} rx={0.75} fill={tinted ? 'currentColor' : 'none'} fillOpacity={tinted ? (duo ? 0.35 : 0.5) : undefined} />
        ))}
        {line && <path d={line} strokeWidth={1.4} />}
      </svg>
    );
  }
  Icon.displayName = `Icon(${name})`;
  return Icon;
}

const flip = (boxes: Box[]): Box[] => boxes.map(([x, y, w, h, t]) => [20 - y - h, x, h, w, t]);
const STACK: Box[] = [
  [2.5, 12.5, 4, 5, true], [2.5, 8.5, 4, 4], [8, 9.5, 4, 8, true], [8, 2.5, 4, 7], [13.5, 13.5, 4, 4, true], [13.5, 6.5, 4, 7],
];
const FULL: Box[] = [
  [2.5, 11.5, 4, 6, true], [2.5, 2.5, 4, 9], [8, 7.5, 4, 10, true], [8, 2.5, 4, 5], [13.5, 13, 4, 4.5, true], [13.5, 2.5, 4, 10.5],
];
const LINE = 'M2.5 7.5 7.5 4l5 2.5 5-4';

export const StackedAreas = make('StackedAreas', [], 'M2.5 17.5h15v-13l-5 3-5-2-5 4zM2.5 13.5l5-3 5 2 5-4');
export const FullAreas = make('FullAreas', [], 'M2.5 2.5h15v15h-15zM2.5 12l5-3 5 2 5-4');
export const Ribbons = make('Ribbons', [[2.5, 9, 3.5, 8.5, true], [2.5, 3.5, 3.5, 5.5], [14, 11.5, 3.5, 6], [14, 2.5, 3.5, 9, true]], 'M6 9c4 0 4-6.500 8-6.500M6 17.500c4 0 4-6 8-6');
export const StackedColumns = make('StackedColumns', STACK);
export const StackedBars = make('StackedBars', flip(STACK));
export const FullColumns = make('FullColumns', FULL);
export const FullBars = make('FullBars', flip(FULL));
export const LineAndColumns = make('LineAndColumns', [[2.5, 12, 4, 5.5, true], [8, 10, 4, 7.5, true], [13.5, 8, 4, 9.5, true]], LINE);
export const LineAndStack = make('LineAndStack', [
  [2.5, 14.5, 4, 3, true], [2.5, 11, 4, 3.5], [8, 13, 4, 4.5, true], [8, 9.5, 4, 3.5], [13.5, 12.5, 4, 5, true], [13.5, 8, 4, 4.5],
], LINE);
