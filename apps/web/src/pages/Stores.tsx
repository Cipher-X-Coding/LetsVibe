import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Store, type Workspace } from '../api';
import { ask } from '../ask';
import { Icon } from '../icons';
import { Section, Status, useLoad } from '../ui';
import { CombinedSettings, StoreSettings } from './StoreSettings';

const number = (n: number) => n.toLocaleString('fa-IR');
const dateTime = (v: string) => new Date(v).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });

function ConnectCard({ workspace }: { workspace: Workspace }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string }>();
  const [error, setError] = useState('');
  return (
    <div className="card">
      <h2>اتصال فروشگاه تازه</h2>
      <ol className="steps">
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

const status = (store: Store) => <span className={store.connected ? 'badge on' : 'badge'}>{store.connected ? '● متصل' : '○ قطع'}</span>;

function StoreCard({ store, owner }: { store: Store; owner: boolean }) {
  const importing = store.connected && store.importDone < store.importTotal;
  return (
    <div className="card store">
      <div className="store-head">
        <span className="avatar" aria-hidden="true"><Icon name="stores" size={22} /></span>
        <span className="title">
          <b>{store.name}</b>
          <span className="muted" dir="ltr">{store.url}</span>
        </span>
        {status(store)}
      </div>
      <dl className="stats">
        <div><dt>سفارش‌ها</dt><dd>{number(store.orderCount)}{store.pending > 0 && <small> · {number(store.pending)} در صف</small>}</dd></div>
        <div><dt>آخرین دریافت</dt><dd>{store.lastSyncAt ? dateTime(store.lastSyncAt) : 'هنوز هیچ'}</dd></div>
        <div><dt>مشخصات مشتری</dt><dd>{store.piiEnabled ? 'ارسال می‌شود' : 'ارسال نمی‌شود'}</dd></div>
      </dl>
      {importing && (
        <label className="field">
          <span>انتقال سفارش‌های قبلی: {number(store.importDone)} از {number(store.importTotal)}</span>
          <progress value={store.importDone} max={store.importTotal} />
        </label>
      )}
      {owner && <Link className="button" to={`/stores/${store.id}`}>تنظیمات فروشگاه</Link>}
    </div>
  );
}

export function Stores({ workspace }: { workspace: Workspace }) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error, reload } = useLoad(load);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  const owner = workspace.role === 'owner';
  const none = data?.length === 0;
  return (
    <>
      <div className="row head">
        <h1>فروشگاه‌ها</h1>
        {owner && data && !none && (
          <button type="button" className={adding ? '' : 'primary'} aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? 'بستن' : '+ اتصال فروشگاه'}
          </button>
        )}
      </div>
      <Status error={error} loading={!data} />
      {owner && (adding || none) && <ConnectCard workspace={workspace} />}
      <div className="stores">
        {data?.map((s) => <StoreCard key={s.id} store={s} owner={owner} />)}
      </div>
      {none && !owner && (
        <div className="card empty"><p className="muted">هنوز فروشگاهی در دسترس شما نیست.</p></div>
      )}
      {owner && data && data.length > 1 && <CombinedSettings workspace={workspace} />}
    </>
  );
}

/** One store: its report settings, then the actions that are hard to undo. */
export function StorePageSettings({ workspace }: { workspace: Workspace }) {
  const { sid } = useParams();
  const navigate = useNavigate();
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error, reload } = useLoad(load);
  const [failed, setFailed] = useState('');
  const path = `workspaces/${workspace.id}/stores/${sid}`;
  const store = data?.find((s) => s.id === sid);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      setFailed('');
      return true;
    } catch (e) {
      setFailed((e as Error).message);
      return false;
    }
  }

  return (
    <>
      <Link className="back" to="/stores">→ فروشگاه‌ها</Link>
      <Status error={error} loading={!data} />
      {data && !store && <p className="muted">این فروشگاه پیدا نشد.</p>}
      {store && (
        <>
          <div className="row head">
            <h1>{store.name}</h1>
            {status(store)}
          </div>
          <StoreSettings path={path} />
          <Section title="اتصال و داده‌ها" hint="قطع اتصال، دریافت داده‌های تازه را متوقف می‌کند. حذف فروشگاه برگشت ندارد.">
            {failed && <p className="error" role="alert">{failed}</p>}
            <div className="row start">
              {store.connected && (
                <button type="button" onClick={async () => {
                  if (await ask({ title: 'اتصال قطع شود؟', text: 'داده‌های دریافت‌شده باقی می‌ماند.', yes: 'قطع اتصال' }) !== null && await run(() => api(`${path}/disconnect`, 'POST'))) await reload();
                }}>قطع اتصال</button>
              )}
              <button type="button" className="danger" onClick={async () => {
                const confirmName = await ask({
                  title: `حذف «${store.name}»`, text: 'همهٔ داده‌های این فروشگاه برای همیشه حذف می‌شود.',
                  input: 'برای تأیید، نام فروشگاه را بنویسید', yes: 'حذف برای همیشه', danger: true,
                });
                if (confirmName !== null && await run(() => api(path, 'DELETE', { confirmName }))) navigate('/stores');
              }}>حذف فروشگاه و داده‌ها</button>
            </div>
          </Section>
        </>
      )}
    </>
  );
}
