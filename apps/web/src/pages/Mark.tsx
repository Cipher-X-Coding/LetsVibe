import { useState } from 'react';
import { api, type Source } from '../api';

interface Props { base: string; store: string; person: string; marked: boolean; source: Source; done: () => Promise<void> }

/** Says that someone has been contacted, so that what came of it can be counted, or takes that back. */
export function MarkButton({ base, store, person, marked, source, done }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    setBusy(true);
    setError('');
    const path = `${base}/${store}/followups`;
    try {
      await (marked ? api(`${path}/${encodeURIComponent(person)}`, 'DELETE') : api(path, 'POST', { person, note: '', source }));
      await done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void toggle()}>{marked ? 'برداشتن علامت' : 'پیگیری شد'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
