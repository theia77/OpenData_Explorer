import type { Step } from './steps';

/** Asks the guide to show where a chapter of the video is done; `detail` is the chapter's title. */
export const TRY_EVENT = 'odx-try';

/** Before a file is open there is nothing to try the other chapters on. The chapter follows once one is. */
export const FIRST_A_FILE: Step = {
  target: '.odx-tiles', title: 'First, open a file', text: 'Use a CSV or Excel file of your own. Once it is open, you are shown where to go next.',
};
export const OPEN_A_FILE = 'Open your data';

const ribbon = (name: string, title: string, text: string): Step[] => [
  { target: `button:${name}`, title, text },
  { target: '.odx-ribbon__tabs', title, text: `This is on the Home tab. ${text}` },
];

/** For each chapter, where to do it in one's own report. The first that is on the screen is shown. */
export const TRIES: Record<string, Step[]> = {
  [OPEN_A_FILE]: [
    { target: '.odx-tiles', title: 'Open your data', text: 'Pick a CSV or Excel file of your own. It is read on this device.' },
    ...ribbon('Get data', 'Open your data', 'Press Get data to add another file to this report.'),
  ],
  'A dashboard in one click': [
    { target: 'button:Suggest charts from my data', title: 'A dashboard in one click', text: 'Press this button. The charts come from your own columns, and you can change every one.' },
    { target: 'button:New page', title: 'A dashboard in one click', text: 'Add an empty page here. It has a button that suggests charts.' },
  ],
  'Click to filter': [{ target: '.canvas-outer', title: 'Click to filter', text: 'Click a bar in one of your charts, and the others follow. Click it again to clear.' }],
  'Build your own chart': [
    { target: 'aside[aria-label="Visualizations"]', title: 'Build your own chart', text: 'Pick a chart here, then tick fields in the Data list. For one small chart per value, drag a field to Small multiples.' },
    { target: '.canvas-outer', title: 'Build your own chart', text: 'Open Visualizations to pick a chart, then Data to choose its fields.' },
  ],
  'Ask AI': ribbon('Ask AI', 'Ask AI', 'Press Ask AI, sign in, and type what you want to see. Your rows are not sent.'),
  'Fix your data': [{ target: '[aria-label="Views"] [aria-label="Data"]', title: 'Fix your data', text: 'Open the Data view, then the menu of a column. Every step is listed there, and you can remove it.' }],
  'Export and save': ribbon('Export', 'Export and save', 'Press Export for a picture, a PDF or a web page. Save, at the top, keeps the whole report as a file.'),
  'Share it': [
    { target: 'button:Share', title: 'Share it', text: 'Press Share, then add the Google email of the person, to view or to edit.' },
    ...ribbon('Save to account', 'Share it', 'Press Save to account and sign in. The Share button then takes its place.'),
  ],
};
