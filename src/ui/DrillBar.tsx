import type { LoadedProject } from '../app/loadProject';
import { projectionName } from '../builder/report';
import { formatValue, type Grouping } from '../format/format';
import { drillFields, drillNext, drillOf, drillUp, type Drill } from '../query/drill';
import type { InteractionState } from '../query/visualQuery';
import type { Visual } from '../report/types';
import { EXPORT_IGNORE_ATTR } from '../export/export';
import { ArrowDown, ArrowUp, DrillIn } from './icons';
import { IconButton } from './kit';
import { fieldFormat } from './visuals/useVisualData';

/** The values picked on the way down, such as "2025 › 2025 Q1"; part of the page, so that a picture of it says so too. */
export function drillPath(visual: Visual, state: InteractionState, project: LoadedProject, grouping: Grouping): string {
  const fields = drillFields(visual);
  const { level, path } = drillOf(visual, state.drill);
  return path.slice(0, level).flatMap((v, i) => (v === undefined || !fields[i] ? []
    : [v === null ? '(Blank)' : formatValue(v, fieldFormat(project.model, fields[i].field), grouping)])).join(' \u203a ');
}

/** The buttons of a chart with several axis fields: up, choose by clicking, and all of the next level. */
export function DrillBar({ visual, state, mode, onMode, onDrill }: {
  visual: Visual; state: InteractionState; mode: boolean; onMode: (on: boolean) => void; onDrill: (to: Drill) => void;
}) {
  const fields = drillFields(visual);
  const at = drillOf(visual, state.drill);
  const above = fields[at.level - 1];
  const below = fields[at.level + 1];
  return (
    <div {...{ [EXPORT_IGNORE_ATTR]: '' }} className="odx-drillbar" role="group" aria-label="Drill" onClick={(e) => e.stopPropagation()}>
      <IconButton
        label={above ? `Drill up to ${projectionName(above)}` : 'Drill up'} icon={<ArrowUp size={16} aria-hidden="true" />}
        disabled={!above} onClick={() => onDrill(drillUp(at))}
      />
      <IconButton
        label="Drill down by clicking" pressed={mode} icon={<DrillIn size={16} aria-hidden="true" />}
        onClick={() => onMode(!mode)}
      />
      <IconButton
        label={below ? `Show all by ${projectionName(below)}` : 'Show the next level'} icon={<ArrowDown size={16} aria-hidden="true" />}
        disabled={!below} onClick={() => onDrill(drillNext(at))}
      />
    </div>
  );
}
