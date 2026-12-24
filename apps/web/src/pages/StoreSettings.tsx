import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, currencyName, ORDER_STATUSES as STATUSES, type Workspace } from '../api';
import { ask } from '../ask';
import { Icon } from '../icons';
import { toast } from '../toast';
import { Glide, Section, Select, Status, useLoad } from '../ui';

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

/** What the owner can change, as it stands in the fields. */
interface Draft {
  saleStatuses: string[]; displayUnit: Settings['displayUnit'];
  paymentGroups: Settings['paymentGroups']; groupsOnDashboard: boolean;
  // Kept as typed, so a half-written number is not rewritten under the cursor.
  fees: Record<string, Terms>;
}

const draftOf = (s: Settings): Draft => ({
  saleStatuses: s.saleStatuses, displayUnit: s.displayUnit, paymentGroups: s.paymentGroups, groupsOnDashboard: s.groupsOnDashboard,
  fees: Object.fromEntries(s.gatewayFees.map((f) => [f.gateway, {
    percent: f.percent ? fa(f.percent) : '', tax: f.tax ? fa(f.tax) : '',
    stages: (f.stages ?? []).map((x) => ({ share: fa(x.share), months: x.months, day: fa(x.day) })),
  }])),
});

const charges = (t: Terms) => !!(t.percent.trim() || t.tax.trim() || t.stages.length);

/** The same choices read the same, in whatever order they were made. */
const comparable = (d: Draft) => JSON.stringify([
  [...d.saleStatuses].sort(), d.displayUnit, d.groupsOnDashboard,
  d.paymentGroups.map((g) => [g.name, [...g.gateways].sort()]),
  Object.entries(d.fees).filter(([, t]) => charges(t)).sort(([a], [b]) => a.localeCompare(b)),
]);

// Changes not yet saved outlive the page, so going back or searching elsewhere loses nothing.
const drafts = new Map<string, Draft>();

/** A link out of the page asks first while something is unsaved; closing the tab does too. */
function useLeaveGuard(dirty: boolean, forget: () => void) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest('a[href^="/"]');
      if (!link || link.hasAttribute('download') || e.ctrlKey || e.metaKey || link.getAttribute('href') === location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      void ask({ title: 'تغییرها ذخیره نشده‌اند', text: 'اگر بروید، تغییرهای این صفحه کنار گذاشته می‌شوند.', yes: 'خروج بدون ذخیره', danger: true })
        .then((answer) => { if (answer !== null) { forget(); void navigate(link.getAttribute('href')!); } });
    };
    addEventListener('beforeunload', unload);
    document.addEventListener('click', click, true);
    return () => { removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true); };
  }, [dirty, forget, navigate]);
}

const WAY = (n: number) => WAYS.find(([count]) => count === n)![1];
const round = (n: number) => Math.round(n).toLocaleString('fa-IR');
const MILLION = 1_000_000;

/** What the typed terms mean for a million of sales, so a slip shows before it is saved. */
function Example({ terms, money }: { terms: Terms; money: string }) {
  const percent = percentOf(terms.percent);
  const tax = percentOf(terms.tax);
  if (!(percent >= 0 && tax >= 0 && percent + tax <= 100)) return <p className="example bad">کارمزد و مالیات باید عددی باشند و جمعشان از ۱۰۰ بیشتر نشود.</p>;
  const net = MILLION * (1 - (percent + tax) / 100);
  const shares = terms.stages.map((x) => percentOf(x.share));
  const sum = shares.reduce((a, b) => a + b, 0);
  const off = terms.stages.length > 0 && !(Math.abs(sum - 100) < 0.01);
  return (
    <div className="example" role="status">
      <p>از هر ۱ میلیون {money} فروش، <b>{round(net)} {money}</b> به حساب شما می‌آید{terms.stages.length ? ':' : '، بدون تأخیر.'}</p>
      {terms.stages.length > 0 && !off && (
        <ul>
          {terms.stages.map((x, i) => (
            <li key={i}>{round(net * shares[i]! / 100)} {money} · روز {x.day || '؟'}، {MONTHS_LATER[x.months]![1]}{x.months ? ' از فروش' : ''}</li>
          ))}
        </ul>
      )}
      {off && <p className="bad">جمع سهم‌ها {Number.isFinite(sum) ? `${fa(sum)}٪` : 'درست'} است؛ باید ۱۰۰٪ شود.</p>}
    </div>
  );
}

const TABS = [['gateways', 'درگاه‌ها'], ['reports', 'گزارش‌ها'], ['connection', 'اتصال']] as const;

export function StoreSettings({ path, connection }: { path: string; connection: ReactNode }) {
  const load = useCallback(() => api<Settings>(`${path}/settings`), [path]);
  const { data, error } = useLoad(load);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('gateways');
  const [value, setValue] = useState<Draft>();
  const [base, setBase] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    if (!data) return;
    setBase(draftOf(data));
    setValue(drafts.get(path) ?? draftOf(data));
  }, [data, path]);
  const dirty = !!value && !!base && comparable(value) !== comparable(base);
  const forget = useCallback(() => { drafts.delete(path); }, [path]);
  useLeaveGuard(dirty, forget);
  useEffect(() => {
    if (!value || !base) return;
    if (dirty) drafts.set(path, value);
    else drafts.delete(path);
  }, [value, base, dirty, path]);

  if (!data || !value) {
    return (
      <>
        <Status error={error} loading />
        {error && connection}
      </>
    );
  }

  const change = (next: Partial<Draft>) => { setValue({ ...value, ...next }); setFailed(''); };
  const groups = value.paymentGroups;
  // A gateway saved in a group or charged stays listed even if no order carries it any more.
  const gateways = [...new Set([...data.seenGateways, ...data.paymentGroups.flatMap((g) => g.gateways), ...data.gatewayFees.map((f) => f.gateway)])];
  // A fully refunded order always stays a sale, so it is not offered here.
  const statuses = [...new Set([...Object.keys(STATUSES), ...data.seenStatuses, ...data.saleStatuses])].filter((s) => s !== 'refunded');
  const money = currencyName(value.displayUnit ?? data.currency);
  const groupName = (i: number) => groups[i]!.name.trim() || `دستهٔ بی‌نام ${fa(i + 1)}`;
  const place = (gateway: string, index: number) => change({
    paymentGroups: groups.map((g, i) => ({ ...g, gateways: [...g.gateways.filter((x) => x !== gateway), ...(i === index ? [gateway] : [])] })),
  });

  async function save() {
    setFailed('');
    try {
      const unnamed = groups.findIndex((g) => !g.name.trim());
      if (unnamed >= 0) throw new Error('برای هر دسته نام بنویسید');
      const empty = groups.find((g) => !g.gateways.length);
      if (empty) throw new Error(`دستهٔ «${empty.name}» درگاهی ندارد؛ آن را در کارت یک درگاه انتخاب کنید یا حذفش کنید`);
      const gatewayFees = Object.entries(value!.fees).filter(([, t]) => charges(t)).map(([gateway, t]) => termsOf(gateway, t));
      setBusy(true);
      await api(`${path}/settings`, 'PATCH', {
        saleStatuses: value!.saleStatuses, displayUnit: value!.displayUnit, paymentGroups: value!.paymentGroups,
        groupsOnDashboard: value!.groupsOnDashboard, gatewayFees,
      });
      drafts.delete(path);
      setBase(value);
      toast('تنظیمات ذخیره شد');
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Glide className="tabs three">
        {TABS.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </Glide>

      {tab === 'gateways' && (
        <>
          <Section title="دسته‌ها" hint="درگاه‌ها را زیر یک نام جمع کنید، مثلاً «آنلاین» یا «حضوری». داشبورد، حسابداری و موجودی نقدی به تفکیک همین دسته‌ها دیده می‌شوند.">
            {groups.map((group, i) => (
              <div className="group" key={i}>
                <div className="group-head">
                  <input aria-label="نام دسته" placeholder="نام دسته" value={group.name} maxLength={40}
                    onChange={(e) => change({ paymentGroups: groups.map((g, j) => (i === j ? { ...g, name: e.target.value } : g)) })} />
                  <button type="button" className="ghost danger" onClick={() => change({ paymentGroups: groups.filter((_, j) => j !== i) })}>حذف</button>
                </div>
                <p className="muted members">{group.gateways.length ? group.gateways.join('، ') : 'در کارت هر درگاه، این دسته را برایش انتخاب کنید.'}</p>
              </div>
            ))}
            {gateways.length > 0 && <button type="button" onClick={() => change({ paymentGroups: [...groups, { name: '', gateways: [] }] })}>+ دستهٔ تازه</button>}
            <label className="check toggle">
              <span>نمایش فروش هر دسته در داشبورد</span>
              <input type="checkbox" role="switch" checked={value.groupsOnDashboard} onChange={(e) => change({ groupsOnDashboard: e.target.checked })} />
            </label>
          </Section>

          <Section title="درگاه‌ها" hint="برای هر درگاه دسته، کارمزد و زمان تسویه را بنویسید. کارمزد و مالیات درصدی از مبلغ پرداختی مشتری‌اند و در «سود» و «موجودی نقدی» حساب می‌شوند.">
            {gateways.length === 0 && <p className="muted">هنوز سفارشی نرسیده است تا درگاه‌ها شناخته شوند.</p>}
            {gateways.map((g) => {
              const t = value.fees[g] ?? NONE;
              const own = groups.findIndex((x) => x.gateways.includes(g));
              const set = (next: Partial<Terms>) => change({ fees: { ...value.fees, [g]: { ...t, ...next } } });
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
                <details className="gate" key={g}>
                  <summary>
                    <span>
                      <b>{g}</b>
                      <span className="muted">
                        {[own >= 0 ? groupName(own) : 'بدون دسته',
                          t.percent.trim() || t.tax.trim() ? `کارمزد ${t.percent.trim() || '۰'}٪${t.tax.trim() ? ` + مالیات ${t.tax.trim()}٪` : ''}` : 'بدون کارمزد',
                          t.stages.length ? `تسویه ${WAY(t.stages.length)}\u200cای` : 'تسویهٔ فوری'].join(' · ')}
                      </span>
                    </span>
                    <Icon name="chevron" size={16} />
                  </summary>
                  <div className="terms">
                    {groups.length > 0 && (
                      <Select label={`دستهٔ ${g}`} prefix="دسته: " value={own} onChange={(i) => place(g, i)}
                        options={[[-1, 'بدون دسته'] as const, ...groups.map((_, i) => [i, groupName(i)] as const)]} />
                    )}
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
                    <Example terms={t} money={money} />
                  </div>
                </details>
              );
            })}
          </Section>
        </>
      )}

      {tab === 'reports' && (
        <>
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
          {['IRT', 'IRR'].includes(data.currency) && (
            <Section title="واحد پول" hint="واحدی که گزارش‌ها برای همهٔ کاربران نشان داده می‌شوند.">
              <Select label="واحد پول گزارش‌ها" value={value.displayUnit ?? data.currency} options={MONEY}
                onChange={(v) => change({ displayUnit: v as 'IRT' | 'IRR' })} />
            </Section>
          )}
        </>
      )}

      {tab === 'connection' && connection}

      {dirty && (
        <div className="savebar">
          {failed ? <p className="error" role="alert">{failed}</p> : <span>تغییرها ذخیره نشده‌اند</span>}
          <button type="button" onClick={() => { forget(); setValue(base); setFailed(''); }}>انصراف</button>
          <button className="primary" disabled={busy}>{busy ? 'لطفاً صبر کنید…' : 'ذخیره'}</button>
        </div>
      )}
    </form>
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
