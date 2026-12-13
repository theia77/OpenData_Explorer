interface LaunchQueue { setConsumer(fn: (params: { files?: { getFile(): Promise<File> }[] }) => void): void }

/** Takes the files another app shared to this one (public/sw.js put them aside). Each is handed over once. */
async function sharedFiles(): Promise<File[]> {
  const kept = await caches.open('odx-shared');
  const files: File[] = [];
  for (const key of await kept.keys()) {
    const entry = await kept.match(key);
    if (entry) files.push(new File([await entry.arrayBuffer()], decodeURIComponent(entry.headers.get('x-name') ?? 'shared.csv')));
    await kept.delete(key);
  }
  return files;
}

/** Calls `onFiles` with files opened with the installed app (a double-click on a laptop) or shared to it (Android). */
export function receiveFiles(onFiles: (files: File[]) => void): void {
  const hand = (files: Promise<File[]>) => void files.then((list) => { if (list.length > 0) onFiles(list); }, () => {});
  (window as unknown as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ files = [] }) => hand(Promise.all(files.map((f) => f.getFile()))));
  if (new URLSearchParams(window.location.search).has('shared')) {
    window.history.replaceState(null, '', window.location.pathname);
    hand(sharedFiles());
  }
}
