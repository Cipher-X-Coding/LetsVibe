import { useCallback } from 'react';
import { api, type Store, type Workspace } from '../api';
import { Status, useLoad } from '../ui';

export function Stores({ workspace }: { workspace: Workspace }) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error } = useLoad(load);
  return (
    <>
      <h1>فروشگاه‌ها</h1>
      <Status error={error} loading={!data} />
      {data?.length === 0 && (
        <div className="card empty">
          <h2>هنوز فروشگاهی متصل نیست</h2>
          <p className="muted">اتصال فروشگاه با افزونهٔ وردپرس در مرحلهٔ بعدی ساخت (M2) اضافه می‌شود.</p>
        </div>
      )}
      {data?.map((s) => (
        <div className="card row" key={s.id}><b>{s.name}</b><span dir="ltr" className="muted">{s.url}</span></div>
      ))}
    </>
  );
}
