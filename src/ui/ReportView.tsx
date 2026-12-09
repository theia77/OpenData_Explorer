import { useReducer, useState } from 'react';
import type { LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import { Canvas } from './Canvas';
import { FilterPane } from './FilterPane';
import { emptyInteractionState, reduceInteraction } from './interaction';
import { PageList } from './PageList';
import { outspaceColor } from './theme';

interface Props {
  project: LoadedProject;
  grouping: Grouping;
}

/** The opened report: page list, the current page's canvas, and any load issues (shown, never blocking). */
export function ReportView({ project, grouping }: Props) {
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [state, dispatch] = useReducer(reduceInteraction, project.report, emptyInteractionState);
  const { pages } = project.report;
  const page = pages[current];
  const selectPage = (i: number) => {
    setCurrent(i);
    setSelected(undefined);
    dispatch({ type: 'page', name: pages[i].name });
  };

  return (
    <div className="report-view" style={{ display: 'flex', height: '100vh', fontFamily: '"Segoe UI", sans-serif' }}>
      <aside style={{ width: 180, flex: 'none', background: '#F0F1F3', borderRight: '1px solid #DADDE1', overflowY: 'auto' }}>
        <h2 style={{ fontSize: 13, margin: '10px' }}>{project.project.name}</h2>
        <PageList pages={pages} current={current} onSelect={selectPage} />
      </aside>
      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: outspaceColor(project.report.theme) }}>
        {(project.layoutOnly || project.issues.length > 0) && (
          <details className="load-issues" open={project.layoutOnly} style={{ background: '#FFF8E1', borderBottom: '1px solid #E8D9A8', padding: '4px 10px', fontSize: 13 }}>
            <summary>
              {project.layoutOnly ? 'No data could be loaded: the report shows its layout only. ' : ''}
              {project.issues.length} issue{project.issues.length === 1 ? '' : 's'} while loading
            </summary>
            <ul style={{ margin: '4px 0' }}>
              {project.issues.map((i, k) => <li key={k}><strong>{i.where}</strong>: {i.reason}</li>)}
            </ul>
          </details>
        )}
        <div style={{ flex: 1, minHeight: 0, padding: 12 }}>
          {page
            ? (
              <Canvas
                key={page.name} project={project} page={page} state={state} dispatch={dispatch} grouping={grouping}
                selected={selected} onSelect={setSelected}
              />
            )
            : <p>This report has no pages.</p>}
        </div>
      </main>
      {page && (
        <aside style={{ width: 240, flex: 'none', background: '#F0F1F3', borderLeft: '1px solid #DADDE1', overflowY: 'auto' }}>
          <FilterPane
            project={project} page={page} visual={page.visuals.find((v) => v.name === selected)}
            state={state} dispatch={dispatch} grouping={grouping}
          />
        </aside>
      )}
    </div>
  );
}
