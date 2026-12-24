import { useCallback, useEffect, useState } from 'react';
import { api, ORDER_STATUSES as STATUSES, type Workspace } from '../api';
import { Form, Section, Select, Status, useLoad } from '../ui';

interface Settings {
  saleStatuses: string[]; displayUnit: 'IRT' | 'IRR' | null; currency: string; seenStatuses: string[];
  paymentGroups: { name: string; gateways: string[] }[]; seenGateways: string[]; groupsOnDashboard: boolean;
  gatewayFees: { gateway: string; percent: number; tax?: number; stages?: { share: number; months: number; day: number }[] }[];
}

/** A typed percent, in Persian or Latin digits, with any of the usual decimal marks. */
const percentOf = (text: string) => Number(text.trim()
  .replace(/[۰-۹٠-٩]/g, (d) => String((d.charCodeAt(0) & 0xf)))
  .replace(/[٫,/]/g, '.').replace(/[%٪]/g, ''));

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 4, useGrouping: false });

/** A gateway's terms as typed. */
interface Terms { percent: string; tax: string; stages: { share: string; months: number; day: string }[] }
const NONE: Terms = { percent: '', tax: '', stages: [] };
const WAYS = [[0, 'فوری'], [1, 'یک مرحله'], [2, 'دو مرحله'], [3, 'سه مرحله'], [4, 'چهار مرحله']] as const;
const MONTHS_LATER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  .map((n) => [n, n === 0 ? 'همان ماه' : n === 1 ? 'ماه بعد' : `${fa(n)} ماه بعد`] as const);

/** Equal shares to start with, a month apart, on the 10th. */
const staged = (count: number): Terms['stages'] => Array.from({ length: count }, (_, i) => ({
  share: fa(i < count - 1 ? Math.floor(100 / count) : 100 - Math.floor(100 / count) * (count - 1)), months: i + 1, day: fa(10),
}));

function termsOf(gateway: string, t: Terms) {
  const percent = percentOf(t.percent);
  const tax = percentOf(t.tax);
  if (!(percent >= 0 && percent <= 100)) throw new Error(`کارمزد «${gateway}» باید عددی بین ۰ تا ۱۰۰ باشد`);
  if (!(tax >= 0 && tax <= 100)) throw new Error(`مالیات «${gateway}» باید عددی بین ۰ تا ۱۰۰ باشد`);
  const stages = t.stages.map((x) => ({ share: percentOf(x.share), months: x.months, day: percentOf(x.day) }));
  if (stages.some((x) => !(x.share > 0 && x.share <= 100))) throw new Error(`سهم هر مرحلهٔ «${gateway}» باید بین ۰ تا ۱۰۰ درصد باشد`);
  if (stages.some((x) => !(Number.isInteger(x.day) && x.day >= 1 && x.day <= 31))) throw new Error(`روز واریز «${gateway}» باید بین ۱ تا ۳۱ باشد`);
  return { gateway, percent, tax, stages };
}

const MONEY = [['IRT', 'تومان'], ['IRR', 'ریال']] as const;

export function StoreSettings({ path }: { path: string }) {
  const load = useCallback(() => api<Settings>(`${path}/settings`), [path]);
  const { data, error } = useLoad(load);
  const [value, setValue] = useState<Settings>();
  const [saved, setSaved] = useState(false);
  // Kept as typed, so a half-written number is not rewritten under the cursor.
  const [fees, setFees] = useState<Record<string, Terms>>({});
  useEffect(() => {
    setValue(data);
    setFees(Object.fromEntries((data?.gatewayFees ?? []).map((f) => [f.gateway, {
      percent: f.percent ? fa(f.percent) : '', tax: f.tax ? fa(f.tax) : '',
      stages: (f.stages ?? []).map((x) => ({ share: fa(x.share), months: x.months, day: fa(x.day) })),
    }])));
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
        const gatewayFees = Object.entries(fees)
          .filter(([, t]) => t.percent.trim() || t.tax.trim() || t.stages.length)
          .map(([gateway, t]) => termsOf(gateway, t));
        await api(`${path}/settings`, 'PATCH', {
          saleStatuses: value.saleStatuses, displayUnit: value.displayUnit, paymentGroups: value.paymentGroups,
          groupsOnDashboard: value.groupsOnDashboard, gatewayFees,
        });
        setSaved(true);
      }}>
        <Section title="دسته‌بندی درگاه‌ها" hint="چند درگاه را زیر یک نام جمع کنید، مثلاً «آنلاین» یا «حضوری». در «همهٔ فروشگاه‌ها» دسته‌های هم‌نام با هم جمع می‌شوند. «حسابداری» و «موجودی نقدی» هم به تفکیک همین دسته‌ها دیده می‌شوند.">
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
          <Section title="کارمزد و تسویهٔ درگاه‌ها" hint="کارمزد و مالیات، هر دو درصدی از مبلغ پرداختی مشتری‌اند، مثلاً ۶٫۵. تسویه یعنی پول فروش هر ماه شمسی کی به حساب شما می‌آید. در «سود» و «موجودی نقدی» حساب می‌شوند.">
            {charged.map((g) => {
              const t = fees[g] ?? NONE;
              const set = (next: Partial<Terms>) => { setFees({ ...fees, [g]: { ...t, ...next } }); setSaved(false); };
              const stage = (i: number, next: Partial<Terms['stages'][number]>) =>
                set({ stages: t.stages.map((x, j) => (i === j ? { ...x, ...next } : x)) });
              const field = (label: string, text: string, onChange: (v: string) => void) => (
                <label>
                  {label}
                  <input inputMode="decimal" dir="ltr" maxLength={8} placeholder="۰" aria-label={`${label} ${g}`} value={text}
                    onChange={(e) => onChange(e.target.value)} />
                </label>
              );
              return (
                <div className="terms" key={g}>
                  <b>{g}</b>
                  <div>
                    {field('کارمزد ٪', t.percent, (percent) => set({ percent }))}
                    {field('مالیات ٪', t.tax, (tax) => set({ tax }))}
                    <Select label={`تسویهٔ ${g}`} prefix="تسویه: " value={t.stages.length} options={WAYS} onChange={(n) => set({ stages: staged(n) })} />
                  </div>
                  {t.stages.map((x, i) => (
                    <div key={i}>
                      {field('سهم ٪', x.share, (share) => stage(i, { share }))}
                      {field('روز', x.day, (day) => stage(i, { day }))}
                      <Select label={`ماه واریز مرحلهٔ ${fa(i + 1)} ${g}`} value={x.months} options={MONTHS_LATER} onChange={(months) => stage(i, { months })} />
                    </div>
                  ))}
                </div>
              );
            })}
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
