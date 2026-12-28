import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { messageOf, type LoadedProject, type Resume } from '../../app/loadProject';
import type { Dataset } from '../../data/dataset';
import { openOdx, saveOdx, savedSignature, type SavedView } from '../../data/odx';
import { datasetProject } from '../../data/workspace';
import type { Engine } from '../../engine/engine';
import { autoGapMs, autoLoads, type Person, type Room } from '../../sync/live';
import { ConflictError, openReport, saveReport, type ReportRow, type ReportVersion } from '../../sync/reports';
import { confirmDialog } from '../kit';
import { useAccount } from './context';

/** How long a change rests before an account report saves itself. */
export const AUTOSAVE_MS = 4000;
/** How often an open account report looks for a newer version. */
const CHECK_MS = 30000;
/** How long a newer version may wait for a quiet moment before it is offered with a button instead. */
export const OFFER_MS = 20000;
/** The last automatic load, kept here because a load starts this screen afresh. */
let lastAuto = { id: '', at: 0 };

let pressed = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel', 'dragend', 'drop']) window.addEventListener(type, () => { pressed = false; }, true);
  window.addEventListener('blur', (e) => { if (e.target === window) pressed = false; });
}
/** False while something would be lost by the screen starting afresh: a drag, an open dialog or menu, typing. */
const quiet = () => !pressed && !document.querySelector('[role="dialog"], [role="menu"]')
  && !document.activeElement?.matches('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea, select, [contenteditable="true"]');

interface Options {
  project: LoadedProject;
  ds: Dataset | undefined;
  viewNow: () => SavedView;
  /** Equal to the last saved signature exactly when nothing has changed. */
  signature: string | undefined;
  unsaved: boolean;
  saving: boolean;
  savingNow: MutableRefObject<boolean>;
  setSaving: (saving: boolean) => void;
  setSaveError: (error: string | undefined) => void;
  setSavedAs: (signature: string) => void;
  createEngine?: () => Promise<Engine>;
  onReload?: (next: LoadedProject) => void;
  /** Where the person is, to come back to after an automatic load; undefined while they must not be interrupted. */
  resume: () => Resume | undefined;
}

/** An open report's tie to its account copy: saving into it, and noticing when it changes elsewhere. */
export function useCloudReport(o: Options) {
  const account = useAccount();
  const [link, setLink] = useState(o.project.cloud);
  /** The newer copy found in the account, or 'gone' when it is no longer there. */
  const [elsewhere, setElsewhere] = useState<ReportRow | 'gone'>();
  // Another person signing in on this tab does not inherit the report.
  const watched = link !== undefined && account?.user?.id === link.userId;
  const writable = watched && link.role !== 'viewer';
  const latest = useRef({ link, account, o });
  latest.current = { link, account, o };
  const [others, setOthers] = useState<Person[]>([]);
  const room = useRef<Room>();
  /** A newer version found no quiet moment, or could not be loaded: it is offered instead. */
  const [offered, setOffered] = useState(false);
  const loading = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** `ask` is the person's own Save, `quiet` the automatic one, `copy` a second report beside the newer one. */
  const save = async (mode: 'ask' | 'quiet' | 'copy') => {
    const { ds } = o;
    if (!ds || !account || o.savingNow.current) return;
    if (!account.user) {
      account.signIn();
      return;
    }
    const userId = account.user.id;
    const ref = writable && mode !== 'copy' ? link : undefined;
    if (mode === 'quiet' && !ref) return;
    o.savingNow.current = true;
    o.setSaveError(undefined);
    try {
      if (!ref && mode === 'ask' && !(await confirmDialog(
        'This report and all the rows in it are uploaded to your OpenData Explorer account. Only you and the people you share it with can open it, but it is not end-to-end encrypted: the owner of this site can technically read it.',
        { title: 'Save to your account?', confirmLabel: 'Upload' },
      ))) return;
      o.setSaving(true);
      const view = o.viewNow();
      const signature = savedSignature(ds, view);
      const bytes = await saveOdx(ds, view);
      const backend = await account.backend();
      const name = ref?.name ?? link?.name ?? o.project.project.name;
      const copyName = `${name} (copy)`;
      let row: ReportRow;
      let role = ref?.role;
      try {
        row = await saveReport(backend, userId, { name: mode === 'copy' ? copyName : name, bytes, ref });
      } catch (e) {
        if (!(e instanceof ConflictError)) throw e;
        if (mode === 'quiet') {
          setElsewhere((await backend.get(ref!.id)) ?? 'gone');
          return;
        }
        const copy = await confirmDialog(
          `${e.message} Nothing was overwritten. You can keep both by saving yours as a separate report.`,
          { title: 'Changed on another device', confirmLabel: 'Save as a copy' },
        );
        if (!copy) return;
        row = await saveReport(backend, userId, { name: copyName, bytes });
        role = undefined;
      }
      setLink({ id: row.id, version: row.version, userId, name: row.name, ...(role ? { role } : {}) });
      setElsewhere(undefined);
      o.setSavedAs(signature);
      if (ref) room.current?.saved();
    } catch (e) {
      o.setSaveError(messageOf(e));
    } finally {
      o.savingNow.current = false;
      o.setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  // A change to an account report saves itself once it has rested. A failed attempt waits for the next change.
  const tried = useRef<string>();
  useEffect(() => {
    if (!writable || !o.unsaved || o.saving || elsewhere !== undefined || tried.current === o.signature) return undefined;
    const timer = setTimeout(() => {
      if (o.savingNow.current || document.querySelector('[role="dialog"]')) return;
      tried.current = o.signature;
      void saveRef.current('quiet');
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [writable, o.unsaved, o.signature, o.saving, elsewhere, o.savingNow]);

  /** What to do on word of a comment (useComments sets it). */
  const onComment = useRef(() => {});
  const checkRef = useRef(() => {});
  useEffect(() => {
    if (!watched) return undefined;
    const check = async () => {
      const { link: now, account: who } = latest.current;
      if (!now || !who || o.savingNow.current) return;
      try {
        const row = await (await who.backend()).get(now.id);
        // A save of our own may have landed while we were asking.
        if (o.savingNow.current || latest.current.link?.version !== now.version) return;
        setElsewhere(!row ? 'gone' : row.version > now.version ? row : undefined);
      } catch {
        // Offline: the next look tries again.
      }
    };
    checkRef.current = () => void check();
    const timer = setInterval(() => void check(), CHECK_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [watched, o.savingNow]);

  // The live room: who else is here, and word of a save. Without it the regular look above still finds newer versions.
  const me = account?.user;
  const myName = me && (me.name?.trim() || me.email);
  const role = link?.role ?? 'owner';
  const roomId = watched && elsewhere !== 'gone' ? link.id : undefined;
  useEffect(() => {
    const join = latest.current.account?.joinRoom;
    if (!roomId || !me || !myName || !join) return undefined;
    let left = false;
    join().then((joinRoom) => {
      if (left) return;
      room.current = joinRoom(roomId, { id: me.id, name: myName, role }, { people: setOthers, changed: () => checkRef.current(), commented: () => onComment.current() });
    }).catch(() => {});
    return () => {
      left = true;
      room.current?.leave();
      room.current = undefined;
      setOthers([]);
    };
  }, [roomId, me?.id, myName, role]);

  const newer = elsewhere === 'gone' ? undefined : elsewhere;
  /** Opens the newer version in place of this one. An automatic load (`resume` given) gives way to anything done meanwhile. */
  const load = async (row: ReportRow, resume?: Resume) => {
    if (!account || !link || !o.createEngine || !o.onReload || loading.current) return;
    loading.current = true;
    const before = o.signature;
    try {
      const bytes = await openReport(await account.backend(), row);
      if (!alive.current) return;
      const { ds, view } = await openOdx(bytes, o.createEngine);
      const now = latest.current.o;
      if (!alive.current || (resume && (now.signature !== before || now.savingNow.current || !now.resume() || !quiet()))) {
        void ds.engine.close().catch(() => {});
        return;
      }
      lastAuto = { id: row.id, at: Date.now() };
      const cloud = { ...link, version: row.version, name: row.name };
      // Read again: the person may have turned a page while it loaded.
      now.onReload!({ ...datasetProject(ds, row.name), saved: view, cloud, ...(resume ? { resume: now.resume() } : {}) });
    } catch (e) {
      if (!resume) o.setSaveError(messageOf(e));
      else {
        // Its file goes when a still newer one is saved: look again. Otherwise the button shows what is wrong.
        const latestRow = await account.backend().then((b) => b.get(row.id)).catch(() => undefined);
        if (latestRow && latestRow.version > row.version) setElsewhere(latestRow);
        else setOffered(true);
      }
    } finally {
      loading.current = false;
    }
  };
  const loadRef = useRef(load);
  loadRef.current = load;

  // With nothing of one's own to lose, a newer version comes in by itself at a quiet moment.
  const waiting = newer !== undefined && !o.unsaved && !offered && autoLoads(newer.size);
  useEffect(() => {
    if (!waiting || !newer) return undefined;
    let due: number | undefined;
    const look = () => {
      if (loading.current || (lastAuto.id === newer.id && Date.now() - lastAuto.at < autoGapMs(newer.size))) return;
      due ??= Date.now();
      const { o: now } = latest.current;
      const resume = now.savingNow.current ? undefined : now.resume();
      if (resume && quiet()) void loadRef.current(newer, resume);
      else if (Date.now() - due >= OFFER_MS) setOffered(true);
    };
    look();
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, [waiting, newer]);
  useEffect(() => { if (!newer) setOffered(false); }, [newer]);

  const loadNewer = async () => {
    if (!newer) return;
    if (o.unsaved && !(await confirmDialog('The changes you made here and have not saved are replaced by the newer version.', {
      title: 'Load the newer version?', confirmLabel: 'Load', danger: true,
    }))) return;
    await load(newer);
  };

  /**
   * Makes an earlier version the current one. What is here now, unsaved changes included, becomes an earlier version
   * first. Throws what went wrong; nothing has changed then, except that unsaved changes may have been saved.
   */
  const restore = async (version: ReportVersion) => {
    const { ds } = o;
    if (!ds || !account || !link || !writable || !o.createEngine || !o.onReload) return;
    if (o.savingNow.current) throw new Error('The report is being saved. Try again in a moment.');
    o.savingNow.current = true;
    o.setSaving(true);
    let opened: Dataset | undefined;
    try {
      const backend = await account.backend();
      const bytes = await backend.getFile(version.path);
      const back = await openOdx(bytes, o.createEngine); // before anything is replaced: a damaged file never is
      opened = back.ds;
      let ref = { id: link.id, version: link.version };
      if (o.unsaved) {
        const view = o.viewNow();
        const signature = savedSignature(ds, view);
        const row = await saveReport(backend, link.userId, { name: link.name, bytes: await saveOdx(ds, view), ref });
        ref = { id: row.id, version: row.version };
        setLink({ ...link, version: row.version });
        o.setSavedAs(signature);
      }
      const row = await saveReport(backend, link.userId, { name: link.name, bytes, ref, keep: true });
      room.current?.saved();
      opened = undefined;
      o.onReload({ ...datasetProject(back.ds, row.name), saved: back.view, cloud: { ...link, version: row.version } });
    } finally {
      void opened?.engine.close().catch(() => {});
      o.savingNow.current = false;
      o.setSaving(false);
    }
  };

  return {
    account, link, watched, restore, writable, others, save, loadNewer, gone: elsewhere === 'gone', onComment,
    commented: () => room.current?.commented(),
    /** A newer version that needs a decision. */
    offer: newer !== undefined && !waiting,
  };
}
