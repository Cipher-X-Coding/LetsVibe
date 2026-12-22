import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router';
import type { Workspace } from './api';
import { Status } from './ui';

export const canExport = (w: Workspace) => w.role === 'owner' || w.sections.includes('export');

async function download(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'ساخت فایل انجام نشد');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await res.blob());
  link.download = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'ravand';
  link.click();
  URL.revokeObjectURL(link.href);
}

/** PDF is made by the browser's own print dialog, which shapes Persian text correctly. */
export function PrintButton({ label, prepare }: { label: string; prepare?: () => void }) {
  return (
    <button type="button" onClick={() => {
      if (prepare) flushSync(prepare);
      window.print();
    }}>{label}</button>
  );
}

/** Files of the chosen store and period. */
export function ExportBar({ workspace, path, query, files, prepare }: {
  workspace: Workspace; path: string; query: string; files?: boolean; prepare?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!canExport(workspace)) return null;
  const get = (kind: 'report' | 'orders', format: 'xlsx' | 'csv', text: string) => (
    <button type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setError('');
      try {
        await download(`/api/${path}/export?${query}&kind=${kind}&format=${format}`);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    }}>{text}</button>
  );
  const overview = workspace.role === 'owner' || workspace.sections.includes('overview');
  return (
    <div className="exports no-print">
      {files && (
        <>
          <span className="muted">گزارش:</span>{get('report', 'xlsx', 'Excel')}{get('report', 'csv', 'CSV')}
          <span className="muted">سفارش‌ها:</span>{get('orders', 'xlsx', 'Excel')}{get('orders', 'csv', 'CSV')}
        </>
      )}
      <span className="muted">PDF:</span>
      <PrintButton label="همین صفحه" prepare={prepare} />
      {overview && <Link to="/summary">خلاصهٔ مدیریتی</Link>}
      <Status error={error} loading={false} />
    </div>
  );
}
