import type { Backend } from './reports';

const KEY = 'odx-device';

export function deviceLabel(userAgent: string): string {
  const browser = /Edg|EdgA|EdgiOS/.test(userAgent) ? 'Edge'
    : /Firefox|FxiOS/.test(userAgent) ? 'Firefox'
    : /OPR\//.test(userAgent) ? 'Opera'
    : /Chrome|CriOS/.test(userAgent) ? 'Chrome'
    : /Safari/.test(userAgent) ? 'Safari' : 'A browser';
  const system = /iPhone/.test(userAgent) ? 'iPhone'
    : /iPad/.test(userAgent) ? 'iPad'
    : /Android/.test(userAgent) ? 'Android'
    : /Windows/.test(userAgent) ? 'Windows'
    : /Mac OS X/.test(userAgent) ? 'Mac'
    : /Linux/.test(userAgent) ? 'Linux' : 'an unknown system';
  return `${browser} on ${system}`;
}

/** This browser's own id, made once. Undefined where the browser keeps nothing. */
export function deviceId(): string | undefined {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

/** Notes that this browser is signed in. Never gets in the way: a failure only leaves the list out of date. */
export async function registerDevice(backend: Backend): Promise<void> {
  const id = deviceId();
  if (!id) return;
  try {
    await backend.saveDevice({ id, label: deviceLabel(navigator.userAgent), last_seen: new Date().toISOString() });
  } catch {
    // Left for the next visit.
  }
}
