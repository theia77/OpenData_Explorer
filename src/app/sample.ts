import type { Engine } from '../engine/engine';
import { memoryProjectFiles } from '../project/files';
import { findPbipProjectsDetailed } from '../project/pbip';
import { loadProject, type LoadedProject } from './loadProject';

export const SAMPLE_FETCH_ERROR = 'Could not load the sample report. Check your connection and try again.';

/** The sample's data file: every data path the sample project reads is served from it. */
const SAMPLE_DATA = 'flight_sample.csv';

/** Relative to the page, so the site works under any base path. Each segment is encoded (names hold spaces). */
const sampleUrl = (rel: string) => `./sample/${rel.split('/').map(encodeURIComponent).join('/')}`;

async function fetchOk(fetchFn: typeof fetch, rel: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(sampleUrl(rel));
  } catch {
    throw new Error(SAMPLE_FETCH_ERROR);
  }
  if (!res.ok) throw new Error(SAMPLE_FETCH_ERROR);
  return res;
}

async function fetchBytes(fetchFn: typeof fetch, rel: string): Promise<Uint8Array> {
  const res = await fetchOk(fetchFn, rel);
  try {
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new Error(SAMPLE_FETCH_ERROR);
  }
}

/**
 * Loads the bundled sample report (public/sample) into a fresh engine. The project files are fetched up front, as
 * listed in sample/manifest.json; the data file is fetched when the load asks for it. A failed fetch rejects with
 * SAMPLE_FETCH_ERROR before any engine is created.
 */
export async function loadSampleProject(
  createEngine: () => Promise<Engine>,
  onStatus: (s: string) => void,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<LoadedProject> {
  onStatus('Downloading the sample report');
  let list: unknown;
  try {
    list = await (await fetchOk(fetchFn, 'manifest.json')).json();
  } catch {
    throw new Error(SAMPLE_FETCH_ERROR);
  }
  if (!Array.isArray(list)) throw new Error(SAMPLE_FETCH_ERROR);
  const paths = list.filter((p): p is string => typeof p === 'string' && p !== SAMPLE_DATA);
  const entries: Record<string, Uint8Array> = {};
  await Promise.all(paths.map(async (p) => { entries[p] = await fetchBytes(fetchFn, p); }));
  const files = memoryProjectFiles(entries);
  const [project] = (await findPbipProjectsDetailed(files)).projects;
  if (!project) throw new Error(SAMPLE_FETCH_ERROR);

  onStatus('Starting the engine');
  return loadProject(files, project, await createEngine(), () => fetchBytes(fetchFn, SAMPLE_DATA), onStatus);
}
