import type { Engine } from './engine';

/**
 * The only folder DuckDB may read in the browser: files the app registers (imports, project data) live here.
 * DuckDB-WASM's file system fetches http(s) and s3 paths itself with XMLHttpRequest, whatever extensions are loaded,
 * so the engine is shut off from every other path, the network included.
 */
export const FILE_DIR = 'odx/';

/**
 * Settings applied to the browser engine before it is used, in this order (verified on DuckDB-WASM 1.5.4):
 * - no extension is installed or loaded on demand, which would download it from the extensions site;
 * - file access is limited to FILE_DIR: any other path, http(s):// and s3:// URLs included, fails with
 *   "Permission Error: Cannot access file ..." before anything is fetched; this can't be switched back on;
 * - the configuration is locked, so no later statement can change any of this.
 */
export const SANDBOX_SQL = [
  'SET autoinstall_known_extensions = false',
  'SET autoload_known_extensions = false',
  'SET allow_community_extensions = false',
  `SET allowed_directories = ['${FILE_DIR}']`,
  'SET enable_external_access = false',
  'SET lock_configuration = true',
];

/** The path SQL uses for a file registered in the sandbox. */
export const sandboxedPath = (name: string) => FILE_DIR + name;

/** Registers a file with the engine and returns the path SQL must use to read it. */
export async function registerEngineFile(engine: Engine, name: string, bytes: Uint8Array): Promise<string> {
  await engine.registerFile(name, bytes);
  return engine.filePath?.(name) ?? name;
}
