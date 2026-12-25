import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import {
  api, currencyName, ORDER_STATUSES as STATUSES, type CategoryShare, type CategoryShareBasis, type CategorySharePerson, type Workspace,
} from '../api';
import {
  DASHBOARD_WIDGET_LABELS, DASHBOARD_WIDGETS, type DashboardWidget,
} from '../../../api/src/reports/dashboard-preferences';
import {
  CATEGORY_SHARE_BASES, CATEGORY_SHARE_BASIS_LABELS, categorySharePercentTotal, categoryShareTotalIs100,
} from '../../../api/src/reports/category-shares';
import { ask } from '../ask';
import { DatePicker, jalaliText } from '../DatePicker';
import { Icon } from '../icons';
import { toast } from '../toast';
import { Glide, Section, Select, Status, useLoad } from '../ui';

interface Settings {
  saleStatuses: string[]; displayUnit: 'IRT' | 'IRR' | null; currency: string; seenStatuses: string[];
  paymentGroups: {
    name: string; gateways: string[];
    target?: { amount?: number; currency?: string; quantity?: number } | null;
    shares?: CategoryShare[];
  }[]; seenGateways: string[]; groupsOnDashboard: boolean; defaultChannel: string | null;
  dashboardPeople: { userId: string; name: string; role: 'owner' | 'member'; widgets: DashboardWidget[] }[];
  sharePeople: CategorySharePerson[];
  gatewayFees: {
    gateway: string; percent: number; tax?: number; stages?: { share: number; months: number; day: number }[];
    earlier?: { before: string; percent: number; tax?: number }[];
  }[];
  alerts: { off: string[]; delayedDays: number };
  monthlyTarget: { amount: number; currency: string } | null;
  monthlyQuantityTarget: number | null;
  missing: { uncosted: number; cash: boolean };
}

/** A typed percent, in Persian or Latin digits, with any of the usual decimal marks. */
const percentOf = (text: string) => Number(text.trim()
  .replace(/[۰-۹٠-٩]/g, (d) => String((d.charCodeAt(0) & 0xf)))
  .replace(/[٫,/]/g, '.').replace(/[%٪]/g, ''));

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 4, useGrouping: false });
/** Keep the number's round-trip precision while using the form's Persian digits. */
const shareText = (n: number) => String(n)
  .replace(/[0-9]/g, (digit) => String.fromCharCode(0x06f0 + Number(digit)))
  .replace('.', '٫');
const personRef = (share: CategoryShare) => share.userId ? `user:${share.userId}` : `person:${share.personId ?? ''}`;
const personValue = (ref: string): Pick<CategoryShare, 'userId' | 'personId'> => ref.startsWith('person:')
  ? { personId: ref.slice(7) } : { userId: ref.slice(5) };

/** A gateway's terms as typed. */
interface Terms {
  percent: string; tax: string; stages: { share: string; months: number; day: string }[];
  /** Rates that held before a date, when the gateway has changed what it keeps. */
  earlier: { before: string; percent: string; tax: string }[];
}
const NONE: Terms = { percent: '', tax: '', stages: [], earlier: [] };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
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
  const earlier = t.earlier.map((x) => ({ before: x.before, percent: percentOf(x.percent), tax: percentOf(x.tax) }));
  if (earlier.some((x) => !(x.percent >= 0 && x.percent <= 100 && x.tax >= 0 && x.tax <= 100))) throw new Error(`کارمزد قبلی «${gateway}» باید عددی بین ۰ تا ۱۰۰ باشد`);
  return { gateway, percent, tax, stages, earlier };
}

const MONEY = [['IRT', 'تومان'], ['IRR', 'ریال']] as const;

interface DraftTarget { amount: string; quantity: string }
/** `person:` names a predefined person; `user:` names a real account. */
interface DraftShare { person: string; basis: CategoryShareBasis; percent: string }
interface DraftGroup { name: string; gateways: string[]; target: DraftTarget; shares: DraftShare[] }

/** What the owner can change, as it stands in the fields. */
interface Draft {
  saleStatuses: string[]; displayUnit: Settings['displayUnit'];
  paymentGroups: DraftGroup[]; groupsOnDashboard: boolean; defaultChannel: string;
  dashboard: Record<string, DashboardWidget[]>;
  // Kept as typed, so a half-written number is not rewritten under the cursor.
  fees: Record<string, Terms>;
  alerts: Settings['alerts'];
  target: string;
  quantityTarget: string;
}

const rials = (unit: string) => (unit === 'IRT' ? 10 : 1);
const amountText = (n: number) => Math.round(n).toLocaleString('fa-IR');
/** A typed sum, in either kind of digits, with or without separators. */
const sumOf = (text: string) => percentOf(text.replace(/[٬،,\s]/g, ''));

const draftOf = (s: Settings): Draft => {
  const unit = s.displayUnit ?? s.currency;
  const money = (amount: number, currency: string) => amountText(['IRT', 'IRR'].includes(s.currency)
    ? amount * rials(currency) / rials(unit) : amount);
  return {
    saleStatuses: s.saleStatuses, displayUnit: s.displayUnit, groupsOnDashboard: s.groupsOnDashboard,
    defaultChannel: s.defaultChannel ?? '*',
    dashboard: Object.fromEntries((s.dashboardPeople ?? []).map((person) => [person.userId, [...person.widgets]])),
    paymentGroups: s.paymentGroups.map((g) => ({
      name: g.name, gateways: g.gateways,
      target: {
        amount: g.target?.amount !== undefined ? money(g.target.amount, g.target.currency ?? s.currency) : '',
        quantity: g.target?.quantity !== undefined ? fa(g.target.quantity) : '',
      },
      shares: (g.shares ?? []).map((share) => ({
        person: personRef(share), basis: share.basis, percent: shareText(share.percent),
      })),
    })),
    // A saved zero is shown as written: it says the gateway keeps nothing, not that nobody has said.
    fees: Object.fromEntries(s.gatewayFees.map((f) => [f.gateway, {
      percent: fa(f.percent), tax: f.tax ? fa(f.tax) : '',
      stages: (f.stages ?? []).map((x) => ({ share: fa(x.share), months: x.months, day: fa(x.day) })),
      earlier: (f.earlier ?? []).map((x) => ({ before: x.before, percent: fa(x.percent), tax: x.tax ? fa(x.tax) : '' })),
    }])),
    alerts: s.alerts,
    target: s.monthlyTarget ? money(s.monthlyTarget.amount, s.monthlyTarget.currency) : '',
    quantityTarget: s.monthlyQuantityTarget != null ? fa(s.monthlyQuantityTarget) : '',
  };
};

const charges = (t: Terms) => !!(t.percent.trim() || t.tax.trim() || t.stages.length || t.earlier.length);

const dashboardComparable = (d: Draft) => JSON.stringify(
  Object.entries(d.dashboard).map(([id, widgets]) => `${id}:${[...widgets].sort().join(',')}`).sort(),
);

/** The same choices read the same, in whatever order they were made. */
const settingsComparable = (d: Draft) => JSON.stringify([
  [...d.saleStatuses].sort(), d.displayUnit, d.groupsOnDashboard, d.defaultChannel,
  d.paymentGroups.map((g) => [
    g.name, [...g.gateways].sort(), g.target.amount.trim(), g.target.quantity.trim(),
    g.shares.map((share) => [share.person, share.basis, share.percent.trim()]),
  ]),
  Object.entries(d.fees).filter(([, t]) => charges(t)).sort(([a], [b]) => a.localeCompare(b)),
  [...d.alerts.off].sort(), d.alerts.delayedDays, d.target.trim(), d.quantityTarget.trim(),
]);
const comparable = (d: Draft) => JSON.stringify([dashboardComparable(d), settingsComparable(d)]);

const ALERTS = [
  ['silent', 'داده از سایت نمی‌رسد'], ['today', 'فروش امروز خیلی کم است'], ['yesterday', 'فروش دیروز کم یا خیلی خوب بود'],
  ['refunds', 'مرجوعی زیاد شده'], ['gateway', 'پرداخت ناموفق یک درگاه زیاد شده'], ['delayed', 'سفارش معطل مانده'],
  ['out', 'کالای پرفروش تمام شده'], ['soon', 'کالا رو به اتمام است'],
] as const;
const DELAYS = [2, 3, 5, 7].map((n) => [n, `${fa(n)} روز`] as const);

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

const TABS = [['gateways', 'درگاه‌ها'], ['reports', 'گزارش‌ها'], ['dashboard', 'داشبورد'], ['connection', 'اتصال']] as const;

export function StoreSettings({ path, connected, connection }: { path: string; connected: boolean; connection: ReactNode }) {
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
  const defaultChannelOptions: [string, string][] = [
    ['*', 'همهٔ درگاه‌ها'],
    ...groups.filter((group) => group.name.trim()).map((group) => [group.name, group.name] as [string, string]),
    ...(groups.length ? [['', 'بدون دسته (مشترک)'] as [string, string]] : []),
  ];
  const place = (gateway: string, index: number) => change({
    paymentGroups: groups.map((g, i) => ({ ...g, gateways: [...g.gateways.filter((x) => x !== gateway), ...(i === index ? [gateway] : [])] })),
  });
  const setShares = (index: number, shares: DraftShare[]) => change({
    paymentGroups: groups.map((group, i) => i === index ? { ...group, shares } : group),
  });
  const sharePeople = (currentRef?: string) => {
    const source: CategorySharePerson[] = data.sharePeople ?? data.dashboardPeople ?? [];
    const people = source.map((person) => ({
      // Once a predefined person has joined, either reference identifies the
      // same real account.  Prefer that account so older saved shares keep
      // selecting the same option instead of becoming an unknown person.
      ref: person.userId ? `user:${person.userId}` : `person:${person.personId ?? ''}`,
      name: person.name, status: person.status,
    }));
    if (currentRef && !people.some((person) => person.ref === currentRef)) {
      people.push({ ref: currentRef, name: 'شخص خارج‌شدهٔ workspace', status: 'pending' as const });
    }
    return people;
  };
  const shareValues = (shares: readonly DraftShare[]) => shares.map((share) => ({
    percent: Number.isFinite(percentOf(share.percent)) ? percentOf(share.percent) : 0,
  }));
  const shareTotal = (shares: readonly DraftShare[]) => categorySharePercentTotal(shareValues(shares));
  const sharesAre100 = (shares: readonly DraftShare[]) => (
    new Set(shares.map((share) => share.person)).size === shares.length
    && shares.every((share) => {
      const percent = percentOf(share.percent);
      return !!share.percent.trim() && Number.isFinite(percent) && percent >= 0 && percent <= 100;
    })
    && categoryShareTotalIs100(shareValues(shares))
  );

  async function save() {
    setFailed('');
    try {
      setBusy(true);
      // Dashboard choices are independent of the gateway form. In particular,
      // an incomplete gateway draft must not prevent a layout-only save.
      if (settingsComparable(value!) !== settingsComparable(base!)) {
        const unnamed = groups.findIndex((g) => !g.name.trim());
        if (unnamed >= 0) throw new Error('برای هر دسته نام بنویسید');
        const empty = groups.find((g) => !g.gateways.length);
        if (empty) throw new Error(`دستهٔ «${empty.name}» درگاهی ندارد؛ آن را در کارت یک درگاه انتخاب کنید یا حذفش کنید`);
        const gatewayFees = Object.entries(value!.fees).filter(([, t]) => charges(t)).map(([gateway, t]) => termsOf(gateway, t));
        const goalNumber = (text: string, label: string) => {
          const n = text.trim() ? sumOf(text) : 0;
          if (!Number.isFinite(n) || n < 0) throw new Error(`${label} باید عدد باشد`);
          return n;
        };
        const unit = value!.displayUnit ?? data!.currency;
        const target = goalNumber(value!.target, 'هدف فروش');
        const quantityTarget = goalNumber(value!.quantityTarget, 'هدف تعداد کالا');
        const paymentGroups = value!.paymentGroups.map((g) => {
          const amount = goalNumber(g.target.amount, `هدف فروش دستهٔ ${g.name}`);
          const quantity = goalNumber(g.target.quantity, `هدف تعداد کالای دستهٔ ${g.name}`);
          if (new Set(g.shares.map((share) => share.person)).size !== g.shares.length) {
            throw new Error(`هر شخص فقط یک بار در دستهٔ «${g.name}» باشد`);
          }
          const shares = g.shares.map((share) => {
            const percent = percentOf(share.percent);
            if (!share.percent.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) {
              throw new Error(`درصد سهم هر شخص در دستهٔ «${g.name}» باید بین ۰ تا ۱۰۰ باشد`);
            }
            return { ...personValue(share.person), basis: share.basis, percent };
          });
          if (shares.length && !categoryShareTotalIs100(shares)) {
            throw new Error(`جمع درصد سهم افراد دستهٔ «${g.name}» باید دقیقاً ۱۰۰ باشد`);
          }
          return {
            name: g.name, gateways: g.gateways,
            ...(amount > 0 || quantity > 0 ? {
              target: { currency: unit, ...(amount > 0 ? { amount } : {}), ...(quantity > 0 ? { quantity } : {}) },
            } : {}),
            ...(shares.length ? { shares } : {}),
          };
        });
        await api(`${path}/settings`, 'PATCH', {
          saleStatuses: value!.saleStatuses, displayUnit: value!.displayUnit, paymentGroups,
          groupsOnDashboard: value!.groupsOnDashboard,
          defaultChannel: value!.defaultChannel === '*' ? null : value!.defaultChannel,
          gatewayFees, alerts: value!.alerts,
          monthlyTarget: target ? { amount: target, currency: unit } : null,
          monthlyQuantityTarget: quantityTarget || null,
        });
      }
      // Layout choices have their own owner-only endpoint and are saved with the same draft.
      await Promise.all((data!.dashboardPeople ?? []).map(async (person) => {
        const widgets = value!.dashboard[person.userId] ?? person.widgets;
        const before = [...person.widgets].sort();
        const after = [...widgets].sort();
        if (JSON.stringify(before) !== JSON.stringify(after)) {
          await api(`${path}/dashboard/${person.userId}`, 'PUT', { widgets });
        }
      }));
      drafts.delete(path);
      setBase(value);
      toast('تنظیمات ذخیره شد');
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Opens the card of a gateway and brings it into view. */
  const show = (gateway: string) => {
    flushSync(() => setTab('gateways'));
    const card = document.querySelector<HTMLDetailsElement>(`[data-gate="${CSS.escape(gateway)}"]`);
    if (!card) return;
    card.open = true;
    card.scrollIntoView({ block: 'center' });
  };

  // Judged by what is saved, since that is what the figures are made from.
  const saved = base!;
  const unsaid = gateways.filter((g) => !charges(saved.fees[g] ?? NONE));
  const loose = saved.paymentGroups.length ? gateways.filter((g) => !saved.paymentGroups.some((x) => x.gateways.includes(g))) : [];
  const fix = (label: string, onClick: () => void) => <button type="button" onClick={onClick}>{label}</button>;
  const gaps: [string, string, ReactNode][] = [];
  if (!connected) gaps.push(['connection', 'سایت وصل نیست و دادهٔ تازه نمی‌رسد.', fix('اتصال', () => setTab('connection'))]);
  if (unsaid.length) gaps.push(['fees', `کارمزد ${unsaid.join('، ')} نوشته نشده (اگر ندارد، ۰ بنویسید).`, fix('درستش کن', () => show(unsaid[0]!))]);
  if (loose.length) gaps.push(['groups', `${loose.join('، ')} در هیچ دسته‌ای نیست.`, fix('درستش کن', () => show(loose[0]!))]);
  if (data.missing.uncosted) gaps.push(['costs', `${amountText(data.missing.uncosted)} کالای فروخته‌شده در ۹۰ روز اخیر قیمت خرید ندارد؛ آن را در ووکامرس بنویسید.`, <Link to="/profit">دیدن</Link>]);
  if (!data.missing.cash) gaps.push(['cash', 'تاریخ شروع موجودی نقدی ثبت نشده است.', <Link to="/cash">ثبت</Link>]);

  return (
    <form className="settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {gaps.length ? (
        <details className="card gaps" open>
          <summary><b>{amountText(gaps.length)} مورد هنوز کامل نیست</b><Icon name="chevron" size={16} /></summary>
          <ul>{gaps.map(([key, text, action]) => <li key={key}><span>{text}</span>{action}</li>)}</ul>
        </details>
      ) : <p className="complete"><span className="status-dot" aria-hidden="true" /> تنظیمات کامل است</p>}
      <Glide className="tabs four">
        {TABS.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </Glide>

      {tab === 'gateways' && (
        <>
          <Section title="دسته‌ها" hint="درگاه‌ها را زیر یک نام جمع کنید، مثلاً «آنلاین» یا «حضوری». برای هر دسته می‌توانید هدف ماهانهٔ جداگانهٔ فروش یا تعداد کالا هم بنویسید.">
            {groups.map((group, i) => (
              <div className="group" key={i}>
                <div className="group-head">
                  <input aria-label="نام دسته" placeholder="نام دسته" value={group.name} maxLength={40}
                    onChange={(e) => change({ paymentGroups: groups.map((g, j) => (i === j ? { ...g, name: e.target.value } : g)) })} />
                  <button type="button" className="ghost danger" onClick={() => change({ paymentGroups: groups.filter((_, j) => j !== i) })}>حذف</button>
                </div>
                <p className="muted members">{group.gateways.length ? group.gateways.join('، ') : 'در کارت هر درگاه، این دسته را برایش انتخاب کنید.'}</p>
                <div className="group-goals">
                  <span className="muted">هدف ماهانهٔ همین دسته</span>
                  <div className="goal-fields">
                    <label>فروش خالص ({money})
                      <input inputMode="decimal" dir="ltr" maxLength={24} placeholder="بدون هدف" aria-label={`هدف فروش ${groupName(i)}`}
                        value={group.target.amount} onChange={(e) => change({
                          paymentGroups: groups.map((g, j) => (i === j ? { ...g, target: { ...g.target, amount: e.target.value } } : g)),
                        })} />
                    </label>
                    <label>تعداد کالا
                      <input inputMode="decimal" dir="ltr" maxLength={12} placeholder="بدون هدف" aria-label={`هدف تعداد کالا ${groupName(i)}`}
                        value={group.target.quantity} onChange={(e) => change({
                          paymentGroups: groups.map((g, j) => (i === j ? { ...g, target: { ...g.target, quantity: e.target.value } } : g)),
                        })} />
                    </label>
                  </div>
                </div>
                <label className="check toggle share-toggle">
                  <span>تقسیم سهم افراد این دسته</span>
                  <input type="checkbox" role="switch" checked={group.shares.length > 0} onChange={(e) => {
                    if (!e.target.checked) { setShares(i, []); return; }
                    const people = sharePeople();
                    const cents = Math.floor(10000 / Math.max(people.length, 1));
                    setShares(i, people.map((person, j) => ({
                      person: person.ref, basis: 'sales',
                      percent: shareText(j === people.length - 1 ? (10000 - cents * (people.length - 1)) / 100 : cents / 100),
                    })));
                  }} />
                </label>
                {group.shares.length > 0 && (
                  <div className="share-editor">
                    <p className={sharesAre100(group.shares) ? 'muted' : 'bad'}>
                      جمع درصد: {fa(shareTotal(group.shares))}٪؛ باید دقیقاً ۱۰۰٪ باشد.
                    </p>
                    {group.shares.map((share, j) => (
                      <div className="share-row" key={`${share.person}:${j}`}>
                        <Select
                          label={`شخص سهم ${groupName(i)}`} className="share-person" value={share.person}
                          options={sharePeople(share.person).map((person) => [
                            person.ref, `${person.name}${person.status === 'pending' ? ' (در انتظار پیوستن)' : ''}`,
                          ] as const)}
                          onChange={(person) => setShares(i, group.shares.map((item, k) => k === j ? { ...item, person } : item))}
                        />
                        <Select
                          label={`مبنای سهم ${groupName(i)}`} className="share-basis" value={share.basis}
                          options={CATEGORY_SHARE_BASES.map((basis) => [basis, CATEGORY_SHARE_BASIS_LABELS[basis]] as const)}
                          onChange={(basis) => setShares(i, group.shares.map((item, k) => k === j ? { ...item, basis } : item))}
                        />
                        <input inputMode="decimal" dir="ltr" maxLength={16} aria-label={`درصد سهم ${groupName(i)}`} value={share.percent} onChange={(e) => setShares(i, group.shares.map((item, k) => k === j ? { ...item, percent: e.target.value } : item))} />
                        <button type="button" className="ghost danger" onClick={() => setShares(i, group.shares.filter((_, k) => k !== j))}>حذف</button>
                      </div>
                    ))}
                    <button type="button" className="ghost" onClick={() => {
                      const person = sharePeople().find((candidate) => !group.shares.some((share) => share.person === candidate.ref));
                      if (person) setShares(i, [...group.shares, { person: person.ref, basis: 'sales', percent: '0' }]);
                    }}>+ اضافه کردن شخص</button>
                  </div>
                )}
              </div>
            ))}
            {gateways.length > 0 && <button type="button" onClick={() => change({ paymentGroups: [...groups, { name: '', gateways: [], target: { amount: '', quantity: '' }, shares: [] }] })}>+ دستهٔ تازه</button>}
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
                <details className="gate" key={g} data-gate={g}>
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
                      {field(t.earlier.length ? 'کارمزد فعلی ٪' : 'کارمزد ٪', t.percent, (percent) => set({ percent }))}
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
                    {t.earlier.map((x, i) => {
                      const past = (next: Partial<Terms['earlier'][number]>) => set({ earlier: t.earlier.map((y, j) => (i === j ? { ...y, ...next } : y)) });
                      return (
                        <fieldset className="past" key={i}>
                          <legend>پیش از {jalaliText(x.before)}</legend>
                          <DatePicker label="تاریخ تغییر" value={x.before} onChange={(before) => past({ before })} />
                          <div>
                            {field('کارمزد قبلی ٪', x.percent, (percent) => past({ percent }))}
                            {field('مالیات قبلی ٪', x.tax, (tax) => past({ tax }))}
                            <button type="button" className="ghost danger" onClick={() => set({ earlier: t.earlier.filter((_, j) => j !== i) })}>حذف</button>
                          </div>
                        </fieldset>
                      );
                    })}
                    <button type="button" className="link" onClick={() => set({ earlier: [...t.earlier, { before: today(), percent: t.percent, tax: t.tax }] })}>
                      کارمزد از تاریخی عوض شده؟
                    </button>
                    {t.earlier.length > 0 && <p className="muted hint">کادرهای بالا کارمزدِ از تاریخ تغییر به بعد است؛ فروش‌های پیش از آن با عدد قبلی حساب می‌شوند.</p>}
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
                onChange={(v) => {
                  const old = value.displayUnit ?? data.currency;
                  const convert = (text: string) => sumOf(text) > 0 ? amountText(sumOf(text) * rials(old) / rials(v)) : text;
                  change({
                    displayUnit: v as 'IRT' | 'IRR',
                    // Every money goal keeps the same value in the other unit.
                    target: convert(value.target),
                    paymentGroups: value.paymentGroups.map((g) => ({
                      ...g, target: { ...g.target, amount: convert(g.target.amount) },
                    })),
                  });
                }} />
            </Section>
          )}
          <Section title="هدف فروش ماهانه" hint="فروش خالصی که برای هر ماه شمسی می‌خواهید. پیشرفتش روی داشبورد دیده می‌شود. خالی یعنی بدون هدف.">
            <label className="field">
              <span>هدف ماه ({money})</span>
              <input inputMode="numeric" dir="ltr" maxLength={24} placeholder="مثلاً ۵۰۰٬۰۰۰٬۰۰۰" value={value.target}
                onChange={(e) => change({ target: e.target.value })}
                onBlur={() => { const n = sumOf(value.target); if (value.target.trim() && n >= 0) change({ target: amountText(n) }); }} />
            </label>
          </Section>
          <Section title="هدف تعداد کالای ماهانه" hint="مجموع تعداد کالاهای فروخته‌شده در هر ماه شمسی، نه تعداد سفارش. مثلاً سه کالا در یک سفارش سه عدد حساب می‌شود و مرجوعی کم می‌شود. پیشرفتش روی داشبورد دیده می‌شود.">
            <label className="field">
              <span>هدف ماه (عدد کالا)</span>
              <input inputMode="decimal" dir="ltr" maxLength={12} placeholder="مثلاً ۱۰۰" value={value.quantityTarget}
                onChange={(e) => change({ quantityTarget: e.target.value })}
                onBlur={() => { const n = sumOf(value.quantityTarget); if (value.quantityTarget.trim() && n >= 0) change({ quantityTarget: fa(n) }); }} />
            </label>
          </Section>
          <Section title="هشدارهای داشبورد" hint="کدام هشدارها نشان داده شوند.">
            {ALERTS.map(([kind, label]) => (
              <label className="check toggle" key={kind}>
                <span>{label}</span>
                <input type="checkbox" role="switch" checked={!value.alerts.off.includes(kind)} onChange={(e) => change({
                  alerts: { ...value.alerts, off: e.target.checked ? value.alerts.off.filter((x) => x !== kind) : [...value.alerts.off, kind] },
                })} />
              </label>
            ))}
            <Select label="سفارش معطل" prefix="سفارش «معطل» است بعد از " value={value.alerts.delayedDays} options={DELAYS}
              onChange={(delayedDays) => change({ alerts: { ...value.alerts, delayedDays } })} />
          </Section>
        </>
      )}

      {tab === 'dashboard' && (
        <>
          <Section title="دستهٔ پیش‌فرض داشبورد" hint="وقتی داشبورد باز می‌شود، همین دسته انتخاب شود. «همهٔ درگاه‌ها» یعنی بدون محدودیت؛ انتخاب دیگری روی همین صفحه فقط برای همین بازدید موقت است و پیش‌فرض را عوض نمی‌کند.">
            <Select label="دسته‌ای که با ورود دیده می‌شود" value={value.defaultChannel} options={defaultChannelOptions}
              onChange={(defaultChannel) => change({ defaultChannel })} />
          </Section>
          <Section title="نمایش داشبورد برای هر شخص" hint="تیک بزنید چه بخش‌هایی برای هر شخص در همین فروشگاه نشان داده شود. فقط مالک می‌تواند این انتخاب‌ها را تغییر دهد؛ در نمای همهٔ فروشگاه‌ها فقط بخش‌های مشترک نمایش داده می‌شوند.">
            {(data.dashboardPeople ?? []).map((person) => {
              const selected = value.dashboard[person.userId] ?? person.widgets;
              const toggle = (widget: DashboardWidget, checked: boolean) => change({
                dashboard: {
                  ...value.dashboard,
                  [person.userId]: checked ? [...selected.filter((x) => x !== widget), widget] : selected.filter((x) => x !== widget),
                },
              });
              return (
                <div className="member dashboard-person" key={person.userId}>
                  <h3>{person.name} <span className="muted">({person.role === 'owner' ? 'مالک' : 'عضو'})</span></h3>
                  <div className="chips" role="group" aria-label={`بخش‌های داشبورد ${person.name}`}>
                    {DASHBOARD_WIDGETS.map((widget) => (
                      <label className="check" key={widget}>
                        <input type="checkbox" checked={selected.includes(widget)} onChange={(e) => toggle(widget, e.target.checked)} />
                        {DASHBOARD_WIDGET_LABELS[widget]}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </Section>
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
