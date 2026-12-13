import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the downloaded tools and the working files live: outside the project, as they are about 1 GB. */
export const WORK = process.env.ODX_FILM ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.cache'), 'odx-film');
export const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const exe = process.platform === 'win32' ? '.exe' : '';
export const ffmpeg = join(WORK, 'ffmpeg', `ffmpeg${exe}`);
export const ffprobe = join(WORK, 'ffmpeg', `ffprobe${exe}`);
export const python = join(WORK, 'venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
