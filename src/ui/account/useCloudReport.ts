import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { messageOf, type LoadedProject } from '../../app/loadProject';
import type { Dataset } from '../../data/dataset';
import { openOdx, saveOdx, savedSignature, type SavedView } from '../../data/odx';
import { datasetProject } from '../../data/workspace';
import type { Engine } from '../../engine/engine';
import { ConflictError, openReport, saveReport, type ReportRow } from '../../sync/reports';
import { confirmDialog } from '../kit';
import { useAccount } from './context';

/** How long a change rests before an account report saves itself. */
export const AUTOSAVE_MS = 4000;
/** How often an open account report looks for a newer version. */
const CHECK_MS = 30000;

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
  const latest = useRef({ link, account });
  latest.current = { link, account };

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
    const timer = setInterval(() => void check(), CHECK_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [watched, o.savingNow]);

  const loadNewer = async () => {
    if (!account || !link || !elsewhere || elsewhere === 'gone' || !o.createEngine || !o.onReload) return;
    if (o.unsaved && !(await confirmDialog('The changes you made here and have not saved are replaced by the newer version.', {
      title: 'Load the newer version?', confirmLabel: 'Load', danger: true,
    }))) return;
    try {
      const bytes = await openReport(await account.backend(), elsewhere);
      const { ds, view } = await openOdx(bytes, o.createEngine);
      const cloud = { ...link, version: elsewhere.version, name: elsewhere.name };
      o.onReload({ ...datasetProject(ds, elsewhere.name), saved: view, cloud });
    } catch (e) {
      o.setSaveError(messageOf(e));
    }
  };

  return { account, link, watched, writable, elsewhere, save, loadNewer };
}
