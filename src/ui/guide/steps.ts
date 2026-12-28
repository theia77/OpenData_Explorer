/** `start` is the start page, `build` a report made from your own files, `layout` an opened Power BI project. */
export type Stage = 'start' | 'build' | 'layout';

export interface Step {
  /** What the step points at: a selector, or `button:` and the button's name. A step whose target isn't on screen is left out. */
  target: string;
  title: string;
  text: string;
}

/** Finds what a step points at, if it is there and can be seen. */
export function locate(target: string): Element | undefined {
  const name = target.startsWith('button:') ? target.slice(7) : undefined;
  return [...document.querySelectorAll(name ? 'button' : target)].find((e) => (
    (!name || e.getAttribute('aria-label') === name || e.textContent?.trim() === name) && e.checkVisibility?.() !== false
  ));
}

const pane = (name: string) => `aside[aria-label="${name}"]`;

export const STEPS: Record<Stage, Step[]> = {
  start: [
    { target: '.odx-tiles', title: 'Start here', text: 'Open an Excel or CSV file to build charts from it, or start blank. Your files stay on this device.' },
    { target: '.odx-drop', title: 'Or drop files', text: 'Drop one or several files here. Each file or sheet becomes a table.' },
  ],
  build: [
    { target: pane('Data'), title: 'Your fields', text: 'These are the columns of your data. Tick one, or drag it onto the page, to chart it.' },
    { target: pane('Visualizations'), title: 'Chart types', text: 'Pick a kind of chart here, then drag fields into the boxes under it.' },
    { target: '.canvas-outer', title: 'The report page', text: 'Drag a visual to move it and drag its handles to resize it. On an empty page, Suggest charts makes a first set.' },
    { target: pane('Filters'), title: 'Filters', text: 'Narrow what one visual, the page or the whole report shows.' },
    { target: '.odx-ribbon__tabs', title: 'The ribbon', text: 'Insert adds visuals and pages, Modeling adds calculations, View has zoom, gridlines and panes.' },
    { target: '.odx-ribbon__file', title: 'Keep your work', text: 'Save the report to open later, or export it as PNG or PDF.' },
  ],
  layout: [
    { target: '.canvas-outer', title: 'The report page', text: 'Drag a visual to move it, drag its handles to resize it, or press Delete to remove it.' },
    { target: '.odx-ribbon__tabs', title: 'The ribbon', text: 'Home has Undo, Redo and Save. View has zoom, gridlines and the list of visuals.' },
    { target: '.odx-ribbon__file', title: 'Save into the project', text: 'Save writes your changes back into the project folder and keeps a backup of the originals.' },
  ],
};
