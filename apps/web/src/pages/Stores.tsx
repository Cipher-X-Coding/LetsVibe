import { useCallback, useEffect, useState } from 'react';
import { api, type Store, type Workspace } from '../api';
import { Status, useLoad } from '../ui';
import { CombinedSettings, StoreSettings } from './StoreSettings';

const number = (n: number) => n.toLocaleString('fa-IR');
const dateTime = (v: string) => new Date(v).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });

function ConnectCard({ workspace }: { workspace: Workspace }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string }>();
  const [error, setError] = useState('');
  return (
    <div className="card">
      <h2>اتصال فروشگاه</h2>
      <ol>
        <li><a href="/ravand-plugin.zip" download>افزونهٔ روند را دانلود کنید</a> و در وردپرس از «افزونه‌ها ← افزودن ← بارگذاری» نصب و فعال کنید.</li>
        <li>در وردپرس به «ووکامرس ← روند» بروید.</li>
        <li>نشانی و کد زیر را وارد کنید.</li>
      </ol>
      {code && (
        <div className="notice">
          <label className="field"><span>نشانی سرور</span>
            <input readOnly dir="ltr" value={location.origin} onFocus={(e) => e.target.select()} /></label>
          <label className="field"><span>کد اتصال (یک‌بارمصرف، تا {dateTime(code.expiresAt)})</span>
            <input readOnly dir="ltr" value={code.code} onFocus={(e) => e.target.select()} /></label>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="primary" onClick={async () => {
        try {
          setCode(await api(`workspaces/${workspace.id}/connect-codes`, 'POST'));
          setError('');
        } catch (e) {
          setError((e as Error).message);
        }
      }}>{code ? 'کد تازه' : 'ساخت کد اتصال'}</button>
    </div>
  );
}

function StoreCard({ store, workspace, reload }: { store: Store; workspace: Workspace; reload: () => Promise<void> }) {
  const path = `workspaces/${workspace.id}/stores/${store.id}`;
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(false);
  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      setError('');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const importing = store.connected && store.importDone < store.importTotal;
  return (
    <div className="card">
      <div className="row">
        <span><b>{store.name}</b> <span className="muted" dir="ltr">{store.url}</span></span>
        <span className={store.connected ? 'badge on' : 'badge'}>{store.connected ? 'متصل' : 'قطع'}</span>
      </div>
      <p className="muted">
        {number(store.orderCount)} سفارش
        {store.pending > 0 && ` · ${number(store.pending)} در صف`}
        {' · '}آخرین دریافت: {store.lastSyncAt ? dateTime(store.lastSyncAt) : 'هنوز چیزی دریافت نشده'}
        {' · '}مشخصات مشتری: {store.piiEnabled ? 'ارسال می‌شود' : 'ارسال نمی‌شود'}
      </p>
      {importing && (
        <label className="field">
          <span>انتقال سفارش‌های قبلی: {number(store.importDone)} از {number(store.importTotal)}</span>
          <progress value={store.importDone} max={store.importTotal} />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {workspace.role === 'owner' && (
        <div>
          <button type="button" className="ghost" aria-expanded={settings} onClick={() => setSettings(!settings)}>تنظیمات گزارش</button>
          {store.connected && (
            <button type="button" className="ghost" onClick={() => {
              if (confirm('اتصال قطع شود؟ داده‌های دریافت‌شده باقی می‌ماند.')) {
                void run(() => api(`${path}/disconnect`, 'POST'));
              }
            }}>قطع اتصال</button>
          )}
          <button type="button" className="ghost danger" onClick={() => {
            const confirmName = prompt(`همهٔ داده‌های این فروشگاه برای همیشه حذف می‌شود. برای تأیید، نام آن را بنویسید:\n${store.name}`);
            if (confirmName !== null) void run(() => api(path, 'DELETE', { confirmName }));
          }}>حذف فروشگاه و داده‌ها</button>
          {settings && <StoreSettings path={path} />}
        </div>
      )}
    </div>
  );
}

export function Stores({ workspace }: { workspace: Workspace }) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error, reload } = useLoad(load);
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  return (
    <>
      <h1>فروشگاه‌ها</h1>
      <Status error={error} loading={!data} />
      {data?.map((s) => <StoreCard key={s.id} store={s} workspace={workspace} reload={reload} />)}
      {data?.length === 0 && workspace.role !== 'owner' && (
        <div className="card empty"><p className="muted">هنوز فروشگاهی در دسترس شما نیست.</p></div>
      )}
      {workspace.role === 'owner' && data && data.length > 1 && <CombinedSettings workspace={workspace} />}
      {workspace.role === 'owner' && <ConnectCard workspace={workspace} />}
    </>
  );
}
