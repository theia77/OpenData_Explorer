import { joinPath, type ProjectFiles } from '../project/files';

/** A picture stored in the report, as a data URL (an exported page then carries it); undefined when it isn't there. */
export type Pictures = (name: string) => Promise<string | undefined>;

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp',
};

/** Each is read once, when something first shows it: a report can hold many large ones on pages nobody opens. */
export function projectPictures(files: ProjectFiles, reportDir: string): Pictures {
  const read = new Map<string, Promise<string | undefined>>();
  const load = async (name: string) => {
    const type = TYPES[name.split('.').pop()!.toLowerCase()];
    const path = joinPath(reportDir, `StaticResources/RegisteredResources/${name}`);
    if (!type || !files.list().includes(path)) return undefined;
    const bytes = await files.read(path);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(text)}`;
  };
  return (name) => {
    if (!read.has(name)) read.set(name, load(name).catch(() => undefined));
    return read.get(name)!;
  };
}
