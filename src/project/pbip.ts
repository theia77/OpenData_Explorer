import { joinPath, type ProjectFiles } from './files';

export interface PbipProject {
  name: string;
  pbipPath: string;
  reportDir: string;
  modelDir: string;
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

async function readJson(files: ProjectFiles, path: string): Promise<any | undefined> {
  try {
    return JSON.parse(await files.readText(path));
  } catch {
    return undefined;
  }
}

export interface SkippedProject { pbipPath: string; reason: string }

/**
 * Finds every `*.pbip` in the opened tree and resolves its report and semantic-model folders.
 * A project that cannot be opened (no report, missing definition.pbir, live connection, bad path) is not
 * dropped silently: it is returned in `skipped` with a reason fit to show the user.
 */
export async function findPbipProjectsDetailed(
  files: ProjectFiles,
): Promise<{ projects: PbipProject[]; skipped: SkippedProject[] }> {
  const projects: PbipProject[] = [];
  const skipped: SkippedProject[] = [];
  const pbips = files.list().filter((p) => p.toLowerCase().endsWith('.pbip')).sort();
  for (const pbipPath of pbips) {
    const skip = (reason: string) => void skipped.push({ pbipPath, reason });
    const pbip = await readJson(files, pbipPath);
    const reportRel: unknown = pbip?.artifacts?.find?.((a: any) => a?.report?.path)?.report?.path;
    if (typeof reportRel !== 'string') {
      skip('This .pbip file does not reference a report');
      continue;
    }
    try {
      const reportDir = joinPath(dirOf(pbipPath), reportRel);
      const pbir = await readJson(files, `${reportDir}/definition.pbir`);
      if (!pbir) {
        skip('Missing definition.pbir in the report folder');
        continue;
      }
      const modelRel: unknown = pbir.datasetReference?.byPath?.path;
      if (typeof modelRel !== 'string') {
        skip(pbir.datasetReference?.byConnection
          ? "This report uses a live connection to a dataset, which isn't supported"
          : 'definition.pbir does not reference a semantic model folder');
        continue;
      }
      const modelDir = joinPath(reportDir, modelRel);
      const base = pbipPath.slice(pbipPath.lastIndexOf('/') + 1);
      projects.push({ name: base.replace(/\.pbip$/i, ''), pbipPath, reportDir, modelDir });
    } catch (e) {
      skip(e instanceof Error ? e.message : String(e));
    }
  }
  return { projects, skipped };
}

/** The projects of findPbipProjectsDetailed, without the skipped ones. */
export async function findPbipProjects(files: ProjectFiles): Promise<PbipProject[]> {
  return (await findPbipProjectsDetailed(files)).projects;
}
