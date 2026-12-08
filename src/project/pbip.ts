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

/** Finds every `*.pbip` in the opened tree and resolves its report and semantic-model folders. */
export async function findPbipProjects(files: ProjectFiles): Promise<PbipProject[]> {
  const found: PbipProject[] = [];
  const pbips = files.list().filter((p) => p.toLowerCase().endsWith('.pbip')).sort();
  for (const pbipPath of pbips) {
    const pbip = await readJson(files, pbipPath);
    const reportRel: unknown = pbip?.artifacts?.find?.((a: any) => a?.report?.path)?.report?.path;
    if (typeof reportRel !== 'string') continue;
    const reportDir = joinPath(dirOf(pbipPath), reportRel);
    const pbir = await readJson(files, `${reportDir}/definition.pbir`);
    const modelRel: unknown = pbir?.datasetReference?.byPath?.path;
    if (typeof modelRel !== 'string') continue;
    const modelDir = joinPath(reportDir, modelRel);
    const base = pbipPath.slice(pbipPath.lastIndexOf('/') + 1);
    found.push({ name: base.replace(/\.pbip$/i, ''), pbipPath, reportDir, modelDir });
  }
  return found;
}
