import { useState } from 'react';
import { describeModel } from '../../ai/plan';
import { messageOf } from '../../app/loadProject';
import type { Model } from '../../model/types';
import type { Account } from '../account/context';
import { Banner, Button, Dialog } from '../kit';

export interface Outcome { added: number; skipped: string[]; notDone?: string }

interface Props {
  account: Account;
  model: Model;
  /** Puts the AI's plan on the page, as one undo step. */
  onPlan: (plan: unknown) => Promise<Outcome>;
  onClose: () => void;
}

/** Today where the person is, for "this year" and "last month". */
function today(): string {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/** Ask for visuals in words. Closes on a clean result; stays open to say anything that was left out. */
export function AskDialog({ account, model, onPlan, onClose }: Props) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<Outcome & { left: number }>();

  if (!account.user) {
    return (
      <Dialog
        open title="Ask AI" onClose={onClose}
        actions={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={account.signIn}>Sign in with Google</Button></>}
      >
        <p className="odx-dialog__text">Sign in to ask for charts in your own words. Everything else works without signing in.</p>
      </Dialog>
    );
  }

  const create = async () => {
    setError(undefined);
    setDone(undefined);
    setBusy(true);
    try {
      const { plan, left } = await account.ask!({ question: question.trim(), tables: describeModel(model), today: today(), newer: true });
      const outcome = await onPlan(plan);
      if (outcome.added > 0 && outcome.skipped.length === 0 && !outcome.notDone) onClose();
      else setDone({ ...outcome, left });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open title="Ask AI" onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
          <Button variant="primary" onClick={() => void create()} disabled={busy || question.trim() === ''}>{busy ? 'Working…' : 'Create'}</Button>
        </>
      }
    >
      <label className="odx-ask">
        <span>What do you want to see?</span>
        <textarea rows={3} maxLength={500} value={question} placeholder="Top 5 products by sales this year, and a matrix of region by product" onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <p className="odx-ask__privacy">Your question and the names of your tables and columns go to Groq, an AI service in the US. Groq does not train AI on them, but may keep them for up to 30 days to look into problems. Your rows are not sent.</p>
      {error && <Banner tone="error">{error}</Banner>}
      {done && (
        <div className="odx-ask__result" role="status">
          <p>{done.added === 0 ? 'Nothing was added.' : `Added ${done.added} visual${done.added === 1 ? '' : 's'}. Undo removes ${done.added === 1 ? 'it' : 'them'}.`}</p>
          {done.notDone && <p>{done.notDone}</p>}
          {done.skipped.length > 0 && <ul>{done.skipped.map((s, i) => <li key={i}>Left out: {s}</li>)}</ul>}
          <p className="odx-ask__privacy">{done.left} question{done.left === 1 ? '' : 's'} left today.</p>
        </div>
      )}
    </Dialog>
  );
}
