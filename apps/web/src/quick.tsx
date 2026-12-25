import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, currencyName, type Cash, type Workspace } from './api';
import { Icon } from './icons';
import { AddCheque, AddEntry } from './pages/Cash';
import { useSwipeDown } from './motion';
import { Glide, Status, useLoad } from './ui';

const KINDS = [['expense', 'هزینه'], ['cheque', 'چک'], ['purchase', 'خرید کالا']] as const;
/** Heard by a page that shows what was just written down. */
export const ENTERED = 'ravand:entered';

function Entry({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const path = `workspaces/${workspace.id}/cash`;
  const load = useCallback(() => api<Cash>(`${path}?period=month`), [path]);
  const { data, error } = useLoad(load);
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('expense');
  const done = async () => { close(); window.dispatchEvent(new Event(ENTERED)); };
  if (!data) return <Status error={error} loading />;
  if (data.since === null) return <p>پیش از ثبت، تاریخ شروع حساب را در <Link to="/cash" onClick={close}>موجودی نقدی</Link> تعیین کنید.</p>;
  const form = { path, money: currencyName(data.currency), channels: data.channels, picked: '*', done };
  return (
    <>
      <Glide className="tabs three">
        {KINDS.map(([key, label]) => <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>{label}</button>)}
      </Glide>
      {kind === 'cheque' ? <AddCheque {...form} /> : <AddEntry key={kind} {...form} only={kind} />}
    </>
  );
}

/** Writing down an expense, a cheque or a purchase without leaving the page one is on. */
export function QuickEntry({ workspace, className }: { workspace: Workspace; className: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { if (open) dialog.current!.showModal(); }, [open]);
  const close = useCallback(() => setOpen(false), []);
  useSwipeDown(dialog, open, close);
  return (
    <>
      <button type="button" className={`${className} no-print`} aria-label="ثبت سریع" aria-haspopup="dialog" aria-expanded={open}
        title="ثبت هزینه، چک یا خرید" onClick={() => setOpen(true)}>
        <Icon name="plus" /><span>ثبت سریع</span>
      </button>
      {open && (
        <dialog ref={dialog} className="sheet-form" aria-label="ثبت سریع" onClose={close}
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div>
            <div className="sheet-head"><h2>ثبت سریع</h2><button type="button" className="ghost" onClick={close}>بستن</button></div>
            <Entry workspace={workspace} close={close} />
          </div>
        </dialog>
      )}
    </>
  );
}
