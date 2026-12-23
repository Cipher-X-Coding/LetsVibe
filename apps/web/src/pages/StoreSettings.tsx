import { useCallback, useEffect, useState } from 'react';
import { api, type Workspace } from '../api';
import { Form, Section, Select, Status, useLoad } from '../ui';

const STATUSES: Record<string, string> = {
  pending: 'در انتظار پرداخت', processing: 'در حال انجام', 'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل‌شده', cancelled: 'لغوشده', failed: 'ناموفق',
};
interface Settings {
  saleStatuses: string[]; displayUnit: 'IRT' | 'IRR' | null; currency: string; seenStatuses: string[];
  paymentGroups: { name: string; gateways: string[] }[]; seenGateways: string[]; groupsOnDashboard: boolean;
  gatewayFees: { gateway: string; percent: number }[];
}

/** A typed percent, in Persian or Latin digits, with any of the usual decimal marks. */
const percentOf = (text: string) => Number(text.trim()
  .replace(/[۰-۹٠-٩]/g, (d) => String((d.charCodeAt(0) & 0xf)))
  .replace(/[٫,/]/g, '.').replace(/[%٪]/g, ''));

const MONEY = [['IRT', 'تومان'], ['IRR', 'ریال']] as const;

export function StoreSettings({ path }: { path: string }) {
  const load = useCallback(() => api<Settings>(`${path}/settings`), [path]);
  const { data, error } = useLoad(load);
  const [value, setValue] = useState<Settings>();
  const [saved, setSaved] = useState(false);
  // Kept as typed, so a half-written number is not rewritten under the cursor.
  const [fees, setFees] = useState<Record<string, string>>({});
  useEffect(() => {
    setValue(data);
    setFees(Object.fromEntries((data?.gatewayFees ?? []).map((f) => [f.gateway, f.percent.toLocaleString('fa-IR', { maximumFractionDigits: 4 })])));
  }, [data]);
  if (!value) return <Status error={error} loading />;

  // A fully refunded order always stays a sale, so it is not offered here.
  const statuses = [...new Set([...Object.keys(STATUSES), ...value.seenStatuses, ...value.saleStatuses])]
    .filter((s) => s !== 'refunded');
  const change = (next: Partial<Settings>) => { setValue({ ...value, ...next }); setSaved(false); };
  // A gateway saved in a group stays listed even if no order carries it any more.
  const gateways = [...new Set([...value.seenGateways, ...value.paymentGroups.flatMap((g) => g.gateways)])];
  const groups = value.paymentGroups;
  const charged = [...new Set([...gateways, ...value.gatewayFees.map((f) => f.gateway)])];
  const changeGroup = (index: number, next: Partial<Settings['paymentGroups'][number]>) =>
    change({ paymentGroups: groups.map((g, i) => (i === index ? { ...g, ...next } : g)) });

  return (
    <div className="settings">
      <Form submit="ذخیرهٔ تنظیمات" onSubmit={async () => {
        const gatewayFees = Object.entries(fees).filter(([, text]) => text.trim()).map(([gateway, text]) => ({ gateway, percent: percentOf(text) }));
        const wrong = gatewayFees.find((f) => !(f.percent >= 0 && f.percent <= 100));
        if (wrong) throw new Error(`کارمزد «${wrong.gateway}» باید عددی بین ۰ تا ۱۰۰ باشد`);
        await api(`${path}/settings`, 'PATCH', {
          saleStatuses: value.saleStatuses, displayUnit: value.displayUnit, paymentGroups: value.paymentGroups,
          groupsOnDashboard: value.groupsOnDashboard, gatewayFees,
        });
        setSaved(true);
      }}>
        <Section title="دسته‌بندی درگاه‌ها" hint="چند درگاه را زیر یک نام جمع کنید، مثلاً «آنلاین» یا «حضوری». در «همهٔ فروشگاه‌ها» دسته‌های هم‌نام با هم جمع می‌شوند.">
          {groups.map((group, i) => (
            <div className="group" key={i}>
              <div className="group-head">
                <input aria-label="نام دسته" placeholder="نام دسته" value={group.name} maxLength={40} required
                  onChange={(e) => changeGroup(i, { name: e.target.value })} />
                <button type="button" className="ghost danger" onClick={() => change({ paymentGroups: groups.filter((_, j) => j !== i) })}>حذف</button>
              </div>
              <div className="chips" role="group" aria-label="درگاه‌های این دسته">
                {gateways.filter((g) => group.gateways.includes(g) || !groups.some((other) => other.gateways.includes(g))).map((g) => (
                  <label className="check" key={g}>
                    <input type="checkbox" checked={group.gateways.includes(g)} onChange={(e) => changeGroup(i, {
                      gateways: e.target.checked ? [...group.gateways, g] : group.gateways.filter((x) => x !== g),
                    })} />
                    {g}
                  </label>
                ))}
              </div>
            </div>
          ))}
          {gateways.length === 0
            ? <p className="muted">هنوز سفارشی نرسیده است تا درگاه‌ها شناخته شوند.</p>
            : <button type="button" onClick={() => change({ paymentGroups: [...groups, { name: '', gateways: [] }] })}>+ دستهٔ تازه</button>}
          <label className="check toggle">
            <span>نمایش فروش هر دسته در داشبورد</span>
            <input type="checkbox" role="switch" checked={value.groupsOnDashboard} onChange={(e) => change({ groupsOnDashboard: e.target.checked })} />
          </label>
        </Section>

        {charged.length > 0 && (
          <Section title="کارمزد درگاه‌ها" hint="درصدی که هر درگاه از مبلغ پرداختی برمی‌دارد، مثلاً ۶٫۵. در صفحهٔ «سود» از سود کم می‌شود. خالی یعنی بدون کارمزد.">
            {charged.map((g) => (
              <label className="fee" key={g}>
                <span>{g}</span>
                <span>
                  <input inputMode="decimal" dir="ltr" maxLength={8} placeholder="۰" value={fees[g] ?? ''}
                    onChange={(e) => { setFees({ ...fees, [g]: e.target.value }); setSaved(false); }} />
                  ٪
                </span>
              </label>
            ))}
          </Section>
        )}

        <Section title="وضعیت‌های فروش" hint="سفارش‌هایی با این وضعیت‌ها «فروش» حساب می‌شوند. سفارش «مستردشده» همیشه فروش است و مبلغ مرجوعی در تاریخ خودش کم می‌شود.">
          <div className="chips" role="group" aria-label="وضعیت‌های فروش">
            {statuses.map((s) => (
              <label className="check" key={s}>
                <input type="checkbox" checked={value.saleStatuses.includes(s)} onChange={(e) => change({
                  saleStatuses: e.target.checked ? [...value.saleStatuses, s] : value.saleStatuses.filter((x) => x !== s),
                })} />
                {STATUSES[s] ?? s}
              </label>
            ))}
          </div>
        </Section>

        {['IRT', 'IRR'].includes(value.currency) && (
          <Section title="واحد پول" hint="واحدی که گزارش‌ها برای همهٔ کاربران نشان داده می‌شوند.">
            <Select label="واحد پول گزارش‌ها" value={value.displayUnit ?? value.currency} options={MONEY}
              onChange={(v) => change({ displayUnit: v as 'IRT' | 'IRR' })} />
          </Section>
        )}
        {saved && <p className="notice" role="status">ذخیره شد.</p>}
      </Form>
    </div>
  );
}

/** The money unit of the view that adds all stores together. */
export function CombinedSettings({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/settings`;
  const load = useCallback(() => api<{ displayUnit: 'IRT' | 'IRR' }>(path), [path]);
  const { data, error, reload } = useLoad(load);
  const [failed, setFailed] = useState('');
  return (
    <div className="card row">
      <span>
        <b>نمای «همهٔ فروشگاه‌ها»</b>
        <span className="muted block">واحد پول جمع فروشگاه‌ها، برای همهٔ کاربران</span>
      </span>
      <Status error={error || failed} loading={false} />
      {data && (
        <Select label="واحد پول جمع فروشگاه‌ها" value={data.displayUnit} options={MONEY} onChange={async (displayUnit) => {
          try {
            await api(path, 'PATCH', { displayUnit });
            setFailed('');
            await reload();
          } catch (err) {
            setFailed((err as Error).message);
          }
        }} />
      )}
    </div>
  );
}
