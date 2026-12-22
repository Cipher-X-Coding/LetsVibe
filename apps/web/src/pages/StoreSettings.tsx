import { useCallback, useEffect, useState } from 'react';
import { api, type Workspace } from '../api';
import { Form, Status, useLoad } from '../ui';

const STATUSES: Record<string, string> = {
  pending: 'در انتظار پرداخت', processing: 'در حال انجام', 'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل‌شده', cancelled: 'لغوشده', failed: 'ناموفق',
};
interface Settings {
  saleStatuses: string[]; displayUnit: 'IRT' | 'IRR' | null; currency: string; seenStatuses: string[];
  paymentGroups: { name: string; gateways: string[] }[]; seenGateways: string[];
  groupsOnDashboard: boolean;
}

export function StoreSettings({ path }: { path: string }) {
  const load = useCallback(() => api<Settings>(`${path}/settings`), [path]);
  const { data, error } = useLoad(load);
  const [value, setValue] = useState<Settings>();
  const [saved, setSaved] = useState(false);
  useEffect(() => setValue(data), [data]);
  if (!value) return <Status error={error} loading />;

  // A fully refunded order always stays a sale, so it is not offered here.
  const statuses = [...new Set([...Object.keys(STATUSES), ...value.seenStatuses, ...value.saleStatuses])]
    .filter((s) => s !== 'refunded');
  const change = (next: Partial<Settings>) => { setValue({ ...value, ...next }); setSaved(false); };

  // A gateway saved in a group stays listed even if no order carries it any more.
  const gateways = [...new Set([...value.seenGateways, ...value.paymentGroups.flatMap((g) => g.gateways)])];
  const groups = value.paymentGroups;
  const changeGroup = (index: number, next: Partial<Settings['paymentGroups'][number]>) =>
    change({ paymentGroups: groups.map((g, i) => (i === index ? { ...g, ...next } : g)) });

  return (
    <Form submit="ذخیرهٔ تنظیمات" onSubmit={async () => {
      await api(`${path}/settings`, 'PATCH', {
        saleStatuses: value.saleStatuses, displayUnit: value.displayUnit, paymentGroups: value.paymentGroups,
        groupsOnDashboard: value.groupsOnDashboard,
      });
      setSaved(true);
    }}>
      <fieldset>
        <legend>وضعیت‌هایی که «فروش» حساب می‌شوند</legend>
        {statuses.map((s) => (
          <label className="check" key={s}>
            <input type="checkbox" checked={value.saleStatuses.includes(s)} onChange={(e) => change({
              saleStatuses: e.target.checked ? [...value.saleStatuses, s] : value.saleStatuses.filter((x) => x !== s),
            })} />
            {STATUSES[s] ?? s}
          </label>
        ))}
        <p className="muted">سفارش «مستردشده» همیشه فروش حساب می‌شود و مبلغ مرجوعی در تاریخ خودش کم می‌شود.</p>
      </fieldset>
      {['IRT', 'IRR'].includes(value.currency) && (
        <label className="field">
          <span>واحد پول گزارش‌ها (برای همهٔ کاربران)</span>
          <select value={value.displayUnit ?? value.currency} onChange={(e) => change({ displayUnit: e.target.value as 'IRT' | 'IRR' })}>
            <option value="IRT">تومان</option>
            <option value="IRR">ریال</option>
          </select>
        </label>
      )}
      <fieldset>
        <legend>دسته‌بندی درگاه‌های پرداخت</legend>
        <p className="muted">چند درگاه را زیر یک نام جمع کنید، مثلاً «آنلاین» یا «حضوری». در گزارش «همهٔ فروشگاه‌ها» دسته‌های هم‌نام با هم جمع می‌شوند.</p>
        <label className="check">
          <input type="checkbox" checked={value.groupsOnDashboard} onChange={(e) => change({ groupsOnDashboard: e.target.checked })} />
          نمایش فروش هر دسته در داشبورد
        </label>
        {groups.map((group, i) => (
          <div className="group" key={i}>
            <label className="field">
              <span>نام دسته</span>
              <input value={group.name} maxLength={40} required onChange={(e) => changeGroup(i, { name: e.target.value })} />
            </label>
            {gateways.filter((g) => group.gateways.includes(g) || !groups.some((other) => other.gateways.includes(g))).map((g) => (
              <label className="check" key={g}>
                <input type="checkbox" checked={group.gateways.includes(g)} onChange={(e) => changeGroup(i, {
                  gateways: e.target.checked ? [...group.gateways, g] : group.gateways.filter((x) => x !== g),
                })} />
                {g}
              </label>
            ))}
            <button type="button" className="ghost danger" onClick={() => change({ paymentGroups: groups.filter((_, j) => j !== i) })}>حذف دسته</button>
          </div>
        ))}
        {gateways.length === 0
          ? <p className="muted">هنوز سفارشی نرسیده است تا درگاه‌ها شناخته شوند.</p>
          : <button type="button" onClick={() => change({ paymentGroups: [...groups, { name: '', gateways: [] }] })}>دستهٔ تازه</button>}
      </fieldset>
      {saved && <p className="notice" role="status">ذخیره شد.</p>}
    </Form>
  );
}

/** The money unit of the view that adds all stores together. */
export function CombinedSettings({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/settings`;
  const load = useCallback(() => api<{ displayUnit: 'IRT' | 'IRR' }>(path), [path]);
  const { data, error, reload } = useLoad(load);
  const [failed, setFailed] = useState('');
  return (
    <div className="card">
      <h2>نمای «همهٔ فروشگاه‌ها»</h2>
      <Status error={error || failed} loading={!data} />
      {data && (
        <label className="field">
          <span>واحد پول جمع فروشگاه‌ها (برای همهٔ کاربران)</span>
          <select value={data.displayUnit} onChange={async (e) => {
            try {
              await api(path, 'PATCH', { displayUnit: e.target.value });
              setFailed('');
              await reload();
            } catch (err) {
              setFailed((err as Error).message);
            }
          }}>
            <option value="IRT">تومان</option>
            <option value="IRR">ریال</option>
          </select>
        </label>
      )}
    </div>
  );
}
