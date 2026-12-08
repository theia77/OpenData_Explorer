/** Read-only view of an opened project folder. Paths are `/`-separated and relative to the opened root. */
export interface ProjectFiles {
  list(): string[];
  read(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export function memoryProjectFiles(entries: Record<string, Uint8Array | string>): ProjectFiles {
  const map = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(entries)) {
    map.set(k, typeof v === 'string' ? encoder.encode(v) : v);
  }
  const get = (path: string): Uint8Array => {
    const v = map.get(path);
    if (!v) throw new Error(`File not found: ${path}`);
    return v;
  };
  return {
    list: () => [...map.keys()],
    read: async (path) => get(path),
    readText: async (path) => {
      const text = decoder.decode(get(path));
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    },
  };
}

/** Joins `rel` onto directory `dir`, resolving `.` and `..`. Result has no leading or trailing slash. */
export function joinPath(dir: string, rel: string): string {
  const out: string[] = [];
  for (const part of `${dir}/${rel}`.split(/[\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}
