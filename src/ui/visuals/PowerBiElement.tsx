import { useEffect, useState, type CSSProperties } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import { pictureName } from '../../report/powerBiLook';
import { boolProp, numProp, pt, strProp, themeColor, withTransparency } from '../theme';
import { Placeholder } from './Placeholder';
import type { VisualProps } from './registry';

type Json = any; // PBIR JSON

/** A picture stored in the report; nothing while it is read or when the file lacks it. */
export function StoredPicture({ project, name, style }: { project: LoadedProject; name: string | undefined; style?: CSSProperties }) {
  const [src, setSrc] = useState<string>();
  const { pictures } = project;
  useEffect(() => {
    let gone = false;
    setSrc(undefined);
    if (name) void pictures?.(name).then((s) => { if (!gone) setSrc(s); });
    return () => { gone = true; };
  }, [pictures, name]);
  return src ? <img src={src} alt="" draggable={false} style={style} /> : null;
}

export const FIT: Record<string, CSSProperties['objectFit']> = { Normal: 'contain', Fit: 'contain', Fill: 'cover', Stretch: 'fill' };
const SIDE: Record<string, CSSProperties['justifyContent']> = { left: 'flex-start', center: 'center', right: 'flex-end' };
const SHAPES: ReadonlySet<string> = new Set(['rectangle', 'rectangleRounded', 'rectangleRoundedByPixel', 'oval', 'line']);

const own = (objs: Record<string, unknown>, obj: string, prop: string): Json => (objs as Json)[obj]?.[0]?.properties?.[prop];

/** The pictures, shapes and buttons of a Power BI file. What a button does there (pages, bookmarks) is not carried out. */
export function PowerBiElement({ project, visual }: VisualProps) {
  const objs = visual.objects;
  const { theme } = project.report;
  if (visual.type === 'image') {
    const radius = numProp(objs, 'image', 'cornerRadius');
    const height = numProp(objs, 'image', 'height');
    const fit = strProp(objs, 'image', 'fit') ?? 'Normal';
    const behind = boolProp(objs, 'image', 'backgroundEnabled')
      ? withTransparency(strProp(objs, 'image', 'backgroundColor') ?? theme.background, numProp(objs, 'image', 'backgroundTransparency')) : undefined;
    return (
      <div className="odx-pbi-element" style={{ justifyContent: 'center', borderRadius: radius, background: behind }}>
        <StoredPicture
          project={project} name={pictureName(own(objs, 'image', 'sourceFile'))}
          style={fit === 'Normal' && height ? { height, maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } : { width: '100%', height: '100%', objectFit: FIT[fit] ?? 'contain' }}
        />
      </div>
    );
  }

  const button = visual.type === 'actionButton';
  const shape = strProp(objs, 'shape', 'tileShape') ?? 'rectangle';
  if (!SHAPES.has(shape)) return <Placeholder reason={`shape ${shape}`} />;
  const line = (boolProp(objs, 'outline', 'show') ?? true)
    ? { colour: withTransparency(strProp(objs, 'outline', 'lineColor') ?? theme.foreground, numProp(objs, 'outline', 'transparency')), weight: numProp(objs, 'outline', 'weight') ?? 1 }
    : undefined;
  const angle = numProp(objs, 'rotation', 'shapeAngle');
  const turned = angle ? `rotate(${angle}deg)` : undefined;
  if (shape === 'line') {
    return <div className="odx-pbi-element" style={{ transform: turned }}>{line && <div style={{ width: '100%', borderTop: `${line.weight}px solid ${line.colour}` }} />}</div>;
  }
  // A button without a fill colour has none; a shape without one has the theme's first colour.
  const fill = strProp(objs, 'fill', 'fillColor') ?? (button ? undefined : themeColor(theme, 0));
  const style: CSSProperties = {
    borderRadius: shape === 'oval' ? '50%' : numProp(objs, 'shape', 'roundEdge') ?? numProp(objs, 'shape', 'rectangleRoundedCurve'),
    background: (boolProp(objs, 'fill', 'show') ?? true) && fill ? withTransparency(fill, numProp(objs, 'fill', 'transparency')) : undefined,
    border: line && `${line.weight}px solid ${line.colour}`, transform: turned,
  };
  const words = boolProp(objs, 'text', 'show') ?? true ? strProp(objs, 'text', 'text') : undefined;
  const label = theme.textClasses.label ?? {};
  const icon = button && (boolProp(objs, 'icon', 'show') ?? true) ? strProp(objs, 'icon', 'shapeType') ?? 'blank' : 'blank';
  // Power BI's own icons (arrows, a question mark and so on) are not in the file.
  if (icon !== 'blank' && icon !== 'custom') return <Placeholder reason={`button icon ${icon}`} />;
  const size = numProp(objs, 'icon', 'iconSize') ?? 20;
  const place = (obj: string, side: string): CSSProperties => ({
    position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: SIDE[strProp(objs, obj, 'horizontalAlignment') ?? side],
    paddingLeft: numProp(objs, obj, 'leftMargin'), paddingRight: numProp(objs, obj, 'rightMargin'),
  });
  return (
    <div className="odx-pbi-element" style={style}>
      {icon === 'custom' && <span style={place('icon', 'center')}><StoredPicture project={project} name={pictureName(own(objs, 'icon', 'image'))} style={{ width: size, height: size, objectFit: 'contain' }} /></span>}
      {words && (
        <span style={{ ...place('text', 'center'), color: strProp(objs, 'text', 'fontColor') ?? label.color, fontSize: pt(numProp(objs, 'text', 'fontSize') ?? label.fontSize), fontFamily: strProp(objs, 'text', 'fontFamily') ?? label.fontFace, fontWeight: boolProp(objs, 'text', 'bold') ? 'bold' : undefined }}>
          {words}
        </span>
      )}
    </div>
  );
}
