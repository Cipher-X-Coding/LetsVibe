import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Form, Status, useLoad } from '../ui';

const STATUSES: Record<string, string> = {
  pending: 'در انتظار پرداخت', processing: 'در حال انجام', 'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل‌شده', cancelled: 'لغوشده', failed: 'ناموفق',
};
interface Settings { saleStatuses: string[]; displayUnit: 'IRT' | 'IRR' | null; currency: string; seenStatuses: string[] }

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

  return (
    <Form submit="ذخیرهٔ تنظیمات" onSubmit={async () => {
      await api(`${path}/settings`, 'PATCH', { saleStatuses: value.saleStatuses, displayUnit: value.displayUnit });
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
      {saved && <p className="notice" role="status">ذخیره شد.</p>}
    </Form>
  );
}
