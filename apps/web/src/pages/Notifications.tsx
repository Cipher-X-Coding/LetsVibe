import { useCallback, useEffect, useState } from 'react';
import { PUSH_KINDS, type PushKind } from '../../../api/src/push/kinds';
import { api, type Workspace } from '../api';
import { currentSubscription, forgetDevice, pushSupported, subscribeDevice } from '../push';
import { noticeSound, saleSound, setNoticeSound, setSaleSound } from '../celebrate';
import { toast } from '../toast';
import { Status } from '../ui';

interface State { publicKey: string; allowed: PushKind[]; kinds: PushKind[] | null; endpoint?: string }

export function NotificationsPage({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/push`;
  const [state, setState] = useState<State>();
  const [chosen, setChosen] = useState<PushKind[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sale, setSale] = useState(() => saleSound());
  const [system, setSystem] = useState(() => noticeSound());

  const load = useCallback(async () => {
    const endpoint = (await currentSubscription())?.endpoint;
    const found = await api<State>(`${path}/state`, 'POST', endpoint ? { endpoint } : {});
    setState({ ...found, endpoint });
    setChosen(found.kinds ?? found.allowed);
  }, [path]);
  useEffect(() => { load().catch((e: Error) => setError(e.message)); }, [load]);

  const run = async (work: () => Promise<void>, said: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
      toast(said);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const on = !!state?.kinds;
  const save = async () => {
    const sub = (await subscribeDevice(state!.publicKey)).toJSON();
    await api(path, 'PUT', { endpoint: sub.endpoint, p256dh: sub.keys!.p256dh, auth: sub.keys!.auth, kinds: chosen });
  };

  return (
    <>
      <div className="row head"><h1>اعلان‌ها</h1></div>
      <div className="card sound-settings">
        <h2>صدای اعلان‌ها</h2>
        <label className="check"><input type="checkbox" checked={sale} onChange={(e) => { setSale(e.target.checked); setSaleSound(e.target.checked); }} /> صدای خرید و فروش</label>
        <label className="check"><input type="checkbox" checked={system} onChange={(e) => { setSystem(e.target.checked); setNoticeSound(e.target.checked); }} /> صدای اعلان‌های سیستم</label>
        <p className="muted">هنگام باز بودن برنامه، صدای اختصاصی پخش می‌شود. هنگام بسته‌بودن برنامه، صدا و نمایش اعلان به تنظیمات مرورگر و سیستم‌عامل بستگی دارد و صدای سفارشی تضمین نمی‌شود.</p>
      </div>
      {!pushSupported() ? (
        <div className="card">
          <p>این مرورگر اعلان را پشتیبانی نمی‌کند.</p>
          <p className="muted">در آیفون اول سایت را با «Add to Home Screen» نصب کنید و از همان آیکن باز کنید. سایت باید با https و گواهی معتبر باز شده باشد.</p>
        </div>
      ) : (
        <>
          <Status error={error} loading={!state && !error} />
          {state && (
            <div className="card">
              <p>{on ? 'اعلان‌ها روی این دستگاه روشن است.' : 'بدون هزینهٔ پیامک، خبرهای مهم روی همین دستگاه برسد.'}</p>
              <fieldset className="checks">
                <legend>از چه چیزهایی خبر بدهیم؟</legend>
                {state.allowed.map((k) => (
                  <label className="check" key={k}><input type="checkbox" checked={chosen.includes(k)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, k] : chosen.filter((x) => x !== k))} /> {PUSH_KINDS[k]}</label>
                ))}
              </fieldset>
              {Notification.permission === 'denied' && <p className="notice">اجازهٔ اعلان برای این سایت بسته شده است؛ در تنظیمات مرورگر بازش کنید.</p>}
              <div className="row start">
                <button type="button" className="primary" disabled={busy || !chosen.length} onClick={() => void run(save, on ? 'ذخیره شد' : 'اعلان‌ها روشن شد')}>{on ? 'ذخیره' : 'روشن‌کردن اعلان‌ها'}</button>
                {on && <button type="button" disabled={busy} onClick={() => void run(() => api(`${path}/test`, 'POST', { endpoint: state.endpoint }).then(() => {}), 'فرستاده شد؛ باید تا چند ثانیهٔ دیگر برسد')}>ارسال آزمایشی</button>}
                {on && <button type="button" className="ghost danger" disabled={busy} onClick={() => void run(() => forgetDevice(state.endpoint), 'اعلان‌ها خاموش شد')}>خاموش‌کردن</button>}
              </div>
              <p className="muted">خبرهای دوره‌ای هر ۱۰ دقیقه بررسی می‌شوند و بین ۹ صبح تا ۱۰ شب ارسال می‌شوند؛ اعلان خرید بلافاصله پس از sync فرستاده می‌شود. هر دستگاه را جدا روشن کنید.</p>
              <p className="muted">اعلان از سرویس گوگل یا اپل می‌گذرد و ممکن است از ایران نرسد؛ اول «ارسال آزمایشی» را بزنید.</p>
            </div>
          )}
        </>
      )}
    </>
  );
}
