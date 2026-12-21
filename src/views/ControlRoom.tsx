import { useMemo, useRef, useState } from 'react';
import {
  Target, BellRing, Package, Wallet, ArrowLeftRight, User, TicketPercent, CalendarClock,
  Store, MessageCircle, Download, Upload, Trash2, Plus, RefreshCw, Printer, Send, Info, Search,
} from 'lucide-react';
import type { Order, Product } from '../lib/types';
import { isCountedRevenue } from '../lib/data';
import { pctChange, topCustomers } from '../lib/analytics';
import { num, compactToman, toFa } from '../lib/format';
import { faDate, faShortDate } from '../lib/jalali';
import { CardHeader } from '../components/ui';
import {
  monthlyTarget, saveTargetOverride, buildAlerts, abcAnalysis, reorderPoints, basketPairs,
  couponStats, customerProfile, SEG_LABELS, channelProfit, customerAggregates,
  orderCogs, orderGrossProfit,
} from '../lib/expansion';
import {
  loadExpenses, saveExpenses, resetExpenses, monthlyFixedTotal, monthlyAdTotal, adForChannel, prorate,
  type ExpenseState,
} from '../lib/expenses';
import {
  parseSettlementCsv, reconcile, buildSampleSettlementCsv, type ReconcileResult,
} from '../lib/reconcile';
import { answerQuestion, type AskAnswer } from '../lib/ask';
import { STORES, compareStores } from '../lib/stores';

type Tab = 'daily' | 'products' | 'profit' | 'reconcile' | 'profile' | 'coupons' | 'digest' | 'stores' | 'ask';

const TABS: { id: Tab; label: string }[] = [
  { id: 'daily', label: 'کنترل روزانه' },
  { id: 'products', label: 'هوش محصولات' },
  { id: 'profit', label: 'سود واقعی' },
  { id: 'reconcile', label: 'تطبیق درگاه' },
  { id: 'profile', label: 'مشتری ۳۶۰' },
  { id: 'coupons', label: 'کوپن و کمپین' },
  { id: 'digest', label: 'گزارش دوره‌ای' },
  { id: 'stores', label: 'چند فروشگاه' },
  { id: 'ask', label: 'پرسش از داده' },
];

const faPct = (n: number) => `${toFa(n.toFixed(1).replace('.', '٫'))}٪`;
const money = (n: number) => `${compactToman(n)} تومان`;
const moneyFull = (n: number) => `${num(n)} تومان`;

interface Props {
  cur: Order[];
  prev: Order[];
  all: Order[];
  catalog: Product[];
  from: number;
  to: number;
  source: 'demo' | 'woocommerce' | 'csv';
  now: number;
  storeId: string;
  onActivateStore: (id: string) => void;
}

export default function ControlRoom({ cur, prev, all, catalog, from, to, source, now, storeId, onActivateStore }: Props) {
  const [tab, setTab] = useState<Tab>('daily');
  const days = useMemo(() => Math.max(1, Math.round((to - from) / 86400000)), [from, to]);

  return (
    <div>
      <div className="segmented seg-tabs" style={{ marginBottom: 18 }} role="tablist" aria-label="ابزارهای اتاق کنترل">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {tab === 'daily' && <DailyTab cur={cur} prev={prev} all={all} catalog={catalog} to={to} days={days} />}
      {tab === 'products' && <ProductsTab cur={cur} all={all} catalog={catalog} days={days} />}
      {tab === 'profit' && <ProfitTab cur={cur} all={all} from={from} to={to} days={days} />}
      {tab === 'reconcile' && <ReconcileTab all={all} />}
      {tab === 'profile' && <ProfileTab all={all} />}
      {tab === 'coupons' && <CouponsTab cur={cur} />}
      {tab === 'digest' && <DigestTab all={all} catalog={catalog} to={to} />}
      {tab === 'stores' && <StoresTab source={source} storeId={storeId} now={now} from={from} to={to} onActivateStore={onActivateStore} />}
      {tab === 'ask' && <AskTab cur={cur} prev={prev} all={all} catalog={catalog} from={from} to={to} days={days} />}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card kpi-card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={{ fontSize: 23 }}>{value}</div>
      {sub && <div className="kpi-foot">{sub}</div>}
    </div>
  );
}

/* ================= کنترل روزانه ================= */
function DailyTab({ cur, prev, all, catalog, to, days }: { cur: Order[]; prev: Order[]; all: Order[]; catalog: Product[]; to: number; days: number }) {
  const [, bump] = useState(0);
  const target = useMemo(() => monthlyTarget(all, to), [all, to]);
  const [draft, setDraft] = useState('');
  const alerts = useMemo(() => buildAlerts({ cur, prev, all, catalog, days }), [cur, prev, all, catalog, days]);
  const reorder = useMemo(() => reorderPoints(cur, catalog, days), [cur, catalog, days]);

  const paceText =
    target.paceRatio >= 1.05 ? 'از مسیر هدف جلوتر هستید؛ همین فرمان را نگه دارید.'
    : target.paceRatio >= 0.9 ? 'دقیقاً روی مسیر هدف هستید.'
    : target.paceRatio >= 0.7 ? 'کمی از مسیر هدف عقبید؛ یک کمپین کوچک می‌تواند جبران کند.'
    : 'از مسیر هدف عقب افتاده‌اید؛ امروز را با کمپین شروع کنید.';

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card">
        <CardHeader
          title={`هدف فروش ${target.monthLabel}`}
          sub="پیشرفت ماه جاری نسبت به هدف"
          right={<span className="tag">{target.isCustom ? 'هدف تنظیم‌شده توسط شما' : 'هدف پیشنهادی سیستم (ماه قبل +۱۰٪)'}</span>}
        />
        <div className="card-bd">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 26, fontWeight: 900 }}>
              {money(target.monthToDate)} <span style={{ fontSize: 14, color: 'var(--ink-3)', fontWeight: 600 }}>از {money(target.target)}</span>
            </div>
            <span style={{ fontWeight: 800, color: target.progressPct >= 100 ? 'var(--green)' : 'var(--ink)' }}>{faPct(target.progressPct)}</span>
          </div>
          <div className="progress" style={{ height: 12, marginTop: 12 }}>
            <i style={{ width: `${Math.min(100, target.progressPct)}%`, background: target.progressPct >= 100 ? 'var(--green)' : 'var(--primary)' }} />
          </div>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', marginTop: 16, marginBottom: 0 }}>
            <div><div className="k">انتظار تا امروز</div><div className="v" style={{ fontSize: 17 }}>{money(target.expectedByNow)}</div></div>
            <div><div className="k">روزی چقدر باید بفروشیم</div><div className="v" style={{ fontSize: 17 }}>{target.progressPct >= 100 ? 'هدف محقق شد' : money(target.requiredPerDay)}</div></div>
            <div><div className="k">روزهای مانده ماه</div><div className="v" style={{ fontSize: 17 }}>{num(target.remainingDays)} روز</div></div>
            <div><div className="k">وضعیت مسیر</div><div className="v" style={{ fontSize: 15 }}>{paceText}</div></div>
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <Target size={16} style={{ color: 'var(--ink-3)' }} />
            <input
              className="input" dir="ltr" style={{ width: 190, textAlign: 'left' }} inputMode="numeric"
              placeholder={num(target.target)} value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
              aria-label="مبلغ هدف ماه (تومان)"
            />
            <span className="muted-text" style={{ fontSize: 12.5 }}>تومان — هدف خودتان را بنویسید</span>
            <button className="btn btn-primary btn-sm" disabled={!draft} onClick={() => { saveTargetOverride(to, Number(draft)); bump((x) => x + 1); setDraft(''); }}>
              ثبت هدف
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <CardHeader title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><BellRing size={17} /> هشدارهای هوشمند</span>} sub="قوانین خودکار روی داده اخیر فروشگاه" />
        <div className="card-bd" style={{ paddingTop: 6 }}>
          {alerts.length === 0 && (
            <div className="alert-box" style={{ background: 'var(--card-soft)', color: 'var(--ink-2)' }}>
              <Info size={17} style={{ flexShrink: 0 }} />
              <span>همه‌چیز عادی است؛ هیچ هشداری در بازه انتخاب‌شده فعال نیست.</span>
            </div>
          )}
          {alerts.map((a) => (
            <div key={a.id} className="cr-alert" style={{ borderColor: a.level === 'danger' ? 'var(--red)' : 'var(--amber, #e8a13a)' }}>
              <div style={{ fontWeight: 800, fontSize: 14 }}>{a.title}</div>
              <div className="muted-text" style={{ fontSize: 13, marginTop: 3 }}>{a.detail}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Package size={17} /> نقطه سفارش مجدد</span>}
          sub="کالاهایی که موجودی‌شان کمتر از ۳۰ روز پوشش فروش دارد"
        />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 640 }}>
            <thead><tr><th>کالا</th><th>موجودی</th><th>فروش روزانه</th><th>پوشش موجودی</th><th>پیشنهاد خرید امروز</th><th>وضعیت</th></tr></thead>
            <tbody>
              {reorder.map((r) => (
                <tr key={r.product.id}>
                  <td style={{ fontWeight: 600 }}>{r.product.name}</td>
                  <td className="num">{num(r.stock)}</td>
                  <td className="num">{`${toFa(r.dailyRate.toFixed(1).replace('.', '٫'))} عدد`}</td>
                  <td className="num" style={{ color: r.coverDays <= 7 ? 'var(--red)' : 'var(--ink)' }}>{`${num(Math.round(r.coverDays))} روز`}</td>
                  <td className="num">{`${num(r.suggestQty)} عدد`}</td>
                  <td>
                    <span className="tag" style={{ background: r.status === 'critical' ? 'rgba(235,60,60,.12)' : 'rgba(232,161,58,.15)', color: r.status === 'critical' ? 'var(--red)' : 'var(--ink)' }}>
                      {r.status === 'critical' ? 'بحرانی — فوراً سفارش بده' : 'به‌زودی سفارش بده'}
                    </span>
                  </td>
                </tr>
              ))}
              {reorder.length === 0 && <tr><td colSpan={6} className="empty-state">کالای در معرض اتمام در این دوره نیست</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ================= هوش محصولات ================= */
function ProductsTab({ cur, all, catalog, days }: { cur: Order[]; all: Order[]; catalog: Product[]; days: number }) {
  void days;
  const abc = useMemo(() => abcAnalysis(cur, catalog), [cur, catalog]);
  const pairs = useMemo(() => basketPairs(all, catalog), [all, catalog]);
  const clsColor: Record<string, string> = { A: 'var(--green)', B: 'var(--primary)', C: 'var(--ink-4)' };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', marginBottom: 0 }}>
        {abc.summary.map((s) => (
          <div className="card kpi-card" key={s.cls}>
            <div className="kpi-label">
              <span className="tag" style={{ background: 'var(--card-soft)', color: clsColor[s.cls], fontWeight: 900 }}>{s.cls}</span>
              {' '}{s.cls === 'A' ? 'ستاره‌ها' : s.cls === 'B' ? 'محصولات میانی' : 'قابل بررسی'}
            </div>
            <div className="kpi-value" style={{ fontSize: 22 }}>{faPct(s.profitShare)} <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>از سود کالا</span></div>
            <div className="kpi-foot">{num(s.count)} کالا · {faPct(s.revenueShare)} از مبلغ فروش</div>
          </div>
        ))}
      </div>

      <div className="card">
        <CardHeader title="تحلیل ABC (پارتو ۸۰/۲۰)" sub="دسته A ستاره‌های سودسازند؛ Cها را با حراج یا حذف، از انبار آزاد کنید" />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 680 }}>
            <thead><tr><th>کالا</th><th>کلاس</th><th>تعداد فروش</th><th>مبلغ فروش</th><th>سود کالا</th><th>سهم تجمعی سود</th></tr></thead>
            <tbody>
              {abc.rows.map((r) => (
                <tr key={r.product.id}>
                  <td style={{ fontWeight: 600 }}>{r.product.name}</td>
                  <td><span className="tag" style={{ background: 'var(--card-soft)', color: clsColor[r.cls], fontWeight: 900, minWidth: 30, textAlign: 'center', display: 'inline-block' }}>{r.cls}</span></td>
                  <td className="num">{num(r.qty)}</td>
                  <td className="num">{num(r.revenue)}</td>
                  <td className="num" style={{ color: r.profit < 0 ? 'var(--red)' : undefined }}>{num(r.profit)}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="progress" style={{ width: 100 }}><i style={{ width: `${Math.min(100, r.cumShare)}%`, background: clsColor[r.cls] }} /></div>
                      <span className="num" style={{ fontSize: 12.5 }}>{faPct(r.cumShare)}</span>
                    </div>
                  </td>
                </tr>
              ))}
              {abc.rows.length === 0 && <tr><td colSpan={6} className="empty-state">داده فروش در این دوره نیست</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <CardHeader title="تحلیل سبد خرید" sub="جفت‌کالاهایی که بیش از حالت تصادفی کنار هم خریده می‌شوند (Lift بالا یعنی پیشنهاد مکمل خوب)" />
        <div className="card-bd" style={{ paddingTop: 8 }}>
          {pairs.length === 0 && <p className="muted-text">جفت معناداری در داده پیدا نشد (حداقل ۱۵ خرید مشترک لازم است).</p>}
          {pairs.map((p, i) => (
            <div key={i} className="insight-row" style={{ alignItems: 'center' }}>
              <div style={{ flex: 1, fontSize: 14 }}>
                <b>{p.aName}</b> <span className="muted">← معمولاً همراه با ←</span> <b>{p.bName}</b>
              </div>
              <span className="muted-text" style={{ fontSize: 12.5 }}>{num(p.cooc)} خرید مشترک</span>
              <span className="tag" style={{ background: 'rgba(0,113,227,.1)', color: 'var(--primary)', fontWeight: 800 }}>
                Lift {toFa(p.lift.toFixed(1).replace('.', '٫'))}×
              </span>
            </div>
          ))}
          <p className="muted-text" style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.8 }}>
            کاربرد: در صفحه محصول A بنویسید «مشتریان این را هم خریده‌اند» و B را پیشنهاد بدهید؛ برای کالاهای C هم می‌توانید B را جفتشان کنید تا موجودی‌شان بچرخد.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ================= سود واقعی ================= */
function ProfitTab({ cur, all, from, to, days }: { cur: Order[]; all: Order[]; from: number; to: number; days: number }) {
  const [exp, setExp] = useState<ExpenseState>(() => loadExpenses());
  const [newLabel, setNewLabel] = useState('');
  const [newAmount, setNewAmount] = useState('');

  const calc = useMemo(() => {
    const counted = cur.filter(isCountedRevenue);
    const gross = counted.reduce((s, o) => s + o.subtotal, 0);
    const discount = counted.reduce((s, o) => s + o.discount, 0);
    const returns = cur.filter((o) => o.status === 'refunded').reduce((s, o) => s + (o.subtotal - o.discount), 0);
    const netGoods = gross - discount - returns;
    const cogs = counted.reduce((s, o) => s + orderCogs(o), 0)
      - cur.filter((o) => o.status === 'refunded').reduce((s, o) => s + orderCogs(o), 0);
    const grossProfit = netGoods - cogs;
    const shipIncome = counted.reduce((s, o) => s + o.shipping, 0);
    const shipCost = Math.round(shipIncome * 0.7);
    const operating = grossProfit + shipIncome - shipCost;
    const fixedP = prorate(monthlyFixedTotal(exp), days);
    const adsP = prorate(monthlyAdTotal(exp), days);
    const net = operating - fixedP - adsP;
    const agg = customerAggregates(all, from, to);
    const cac = agg.newInPeriod ? adsP / agg.newInPeriod : 0;
    const poas = adsP ? ((grossProfit - adsP) / adsP) * 100 : 0;
    return { gross, discount, returns, netGoods, cogs, grossProfit, shipIncome, shipCost, operating, fixedP, adsP, net, cac, poas, agg };
  }, [cur, all, from, to, days, exp]);

  const channels = useMemo(() => channelProfit(cur), [cur]);
  const ltvCac = calc.cac ? calc.agg.avgProfit / calc.cac : 0;

  const update = (next: ExpenseState) => { setExp(next); saveExpenses(next); };
  const updFixed = (id: string, patch: Partial<ExpenseState['fixed'][number]>) =>
    update({ ...exp, fixed: exp.fixed.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  const updAd = (channel: string, label: string, amount: number) =>
    update({ ...exp, ads: exp.ads.map((a) => (a.channel === channel && a.label === label ? { ...a, amount } : a)) });

  const rows: { label: string; value: number; bold?: boolean; total?: boolean }[] = [
    { label: 'فروش ناخالص کالا', value: calc.gross },
    { label: 'کسر: تخفیف و برگشتی', value: -(calc.discount + calc.returns) },
    { label: 'فروش خالص کالا', value: calc.netGoods, bold: true },
    { label: 'کسر: بهای تمام‌شده کالا', value: -calc.cogs },
    { label: 'سود ناخالص کالا', value: calc.grossProfit, bold: true },
    { label: 'خالص ارسال (دریافتی − هزینه برآوردی)', value: calc.shipIncome - calc.shipCost },
    { label: 'سود عملیاتی قبل از هزینه ثابت و تبلیغات', value: calc.operating, bold: true },
    { label: `کسر: هزینه‌های ثابت دوره (${num(days)} روز)`, value: -calc.fixedP },
    { label: 'کسر: هزینه تبلیغات دوره', value: -calc.adsP },
    { label: 'سود خالص واقعی دوره', value: calc.net, total: true },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', marginBottom: 0 }}>
        <Stat label="سود خالص این دوره" value={money(calc.net)} sub={`حاشیه خالص ${faPct(calc.netGoods ? (calc.net / calc.netGoods) * 100 : 0)} از فروش خالص`} />
        <Stat label="هزینه جذب هر مشتری جدید (CAC)" value={calc.cac ? money(calc.cac) : '—'} sub={`${num(calc.agg.newInPeriod)} مشتری جدید در دوره`} />
        <Stat label="نسبت LTV به CAC" value={ltvCac ? `${toFa(ltvCac.toFixed(1).replace('.', '٫'))}:۱` : '—'} sub="معیار رایج بازار: حداقل ۳:۱" />
        <Stat label="POAS کل" value={calc.adsP ? faPct(calc.poas) : '—'} sub="سود به ازای هر تومان تبلیغ (بعد از کم‌کردن تبلیغ)" />
      </div>

      <div className="card">
        <CardHeader title="صورت سود خالص" sub="سود بعد از همه هزینه‌های ثابت و تبلیغات دوره" />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 520 }}>
            <thead><tr><th>شرح</th><th>مبلغ (تومان)</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className={r.total ? 'stmt-total' : undefined}>
                  <td style={{ fontWeight: r.bold || r.total ? 800 : 500 }}>{r.label}</td>
                  <td className="num" style={{ fontWeight: r.bold || r.total ? 800 : 500, color: r.value < 0 ? 'var(--red)' : r.total ? (r.value >= 0 ? 'var(--green)' : 'var(--red)') : undefined }}>
                    {r.value < 0 ? `(${num(Math.abs(r.value))})` : num(r.value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2eq">
        <div className="card">
          <CardHeader
            title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Wallet size={17} /> هزینه‌های ثابت ماهانه</span>}
            sub={`جمع ماهانه: ${moneyFull(monthlyFixedTotal(exp))}`}
            right={<button className="btn btn-ghost btn-sm" onClick={() => update(resetExpenses())}><RefreshCw size={14} /> بازنشانی نمونه</button>}
          />
          <div className="card-bd" style={{ paddingTop: 4 }}>
            {exp.fixed.map((f) => (
              <div key={f.id} className="cr-row">
                <input className="input" value={f.label} onChange={(e) => updFixed(f.id, { label: e.target.value })} aria-label="عنوان هزینه" />
                <input className="input" dir="ltr" style={{ width: 150, textAlign: 'left' }} inputMode="numeric" value={f.amount || ''} onChange={(e) => updFixed(f.id, { amount: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })} aria-label="مبلغ ماهانه تومان" />
                <button className="top-icon-btn" title="حذف" aria-label={`حذف ${f.label}`} onClick={() => update({ ...exp, fixed: exp.fixed.filter((x) => x.id !== f.id) })}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <div className="cr-row" style={{ marginTop: 6 }}>
              <input className="input" placeholder="عنوان هزینه جدید (مثلاً اجاره انبار)" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
              <input className="input" dir="ltr" style={{ width: 150, textAlign: 'left' }} inputMode="numeric" placeholder="تومان در ماه" value={newAmount} onChange={(e) => setNewAmount(e.target.value.replace(/[^\d]/g, ''))} />
              <button className="btn btn-primary btn-sm" disabled={!newLabel.trim() || !newAmount}
                onClick={() => { update({ ...exp, fixed: [...exp.fixed, { id: `c${Date.now()}`, label: newLabel.trim(), amount: Number(newAmount) }] }); setNewLabel(''); setNewAmount(''); }}>
                <Plus size={15} /> افزودن
              </button>
            </div>
            <p className="muted-text" style={{ fontSize: 12, marginTop: 10 }}>مبالغ پیش‌فرض نمونه‌اند؛ هزینه واقعی خودتان را وارد کنید. برای دوره انتخاب‌شده به‌صورت روزانه سهم‌بندی می‌شوند.</p>
          </div>
        </div>

        <div className="card">
          <CardHeader title="هزینه تبلیغات ماهانه به تفکیک کانال" sub={`جمع ماهانه: ${moneyFull(monthlyAdTotal(exp))}`} />
          <div className="card-bd" style={{ paddingTop: 4 }}>
            {exp.ads.map((a, i) => (
              <div key={`${a.channel}-${a.label}-${i}`} className="cr-row">
                <div style={{ flex: 1, minWidth: 140 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{a.channel}</div>
                  <div className="muted-text" style={{ fontSize: 12 }}>{a.label}</div>
                </div>
                <input className="input" dir="ltr" style={{ width: 140, textAlign: 'left' }} inputMode="numeric"
                  value={a.amount || ''} onChange={(e) => updAd(a.channel, a.label, Number(e.target.value.replace(/[^\d]/g, '')) || 0)}
                  aria-label={`هزینه تبلیغ ماهانه ${a.channel}`} />
                <span className="muted-text" style={{ fontSize: 11.5 }}>تومان/ماه</span>
              </div>
            ))}
            <p className="muted-text" style={{ fontSize: 12, marginTop: 10, lineHeight: 1.8 }}>
              POAS هر کانال پایین‌تر آمده است. کانالی که POAS منفی دارد یعنی از سود کالا بیشتر از ارزشش برای تبلیغ خرج کرده‌اید.
            </p>
          </div>
        </div>
      </div>

      <div className="card">
        <CardHeader title="سود و تبلیغ به تفکیک کانال فروش" sub="سود ناخالص هر کانال در برابر هزینه تبلیغ همان کانال" />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 620 }}>
            <thead><tr><th>کانال</th><th>سفارش</th><th>سود ناخالص کانال</th><th>هزینه تبلیغ دوره</th><th>POAS کانال</th></tr></thead>
            <tbody>
              {channels.map((c) => {
                const adP = prorate(adForChannel(exp, c.channel), days);
                const poas = adP ? ((c.profit - adP) / adP) * 100 : null;
                return (
                  <tr key={c.channel}>
                    <td style={{ fontWeight: 700 }}>{c.channel}</td>
                    <td className="num">{num(c.orders)}</td>
                    <td className="num">{num(c.profit)}</td>
                    <td className="num">{adP ? num(adP) : '—'}</td>
                    <td className="num" style={{ fontWeight: 800, color: poas === null ? 'var(--ink-4)' : poas >= 0 ? 'var(--green)' : 'var(--red)' }}>
                      {poas === null ? 'بدون تبلیغ' : faPct(poas)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ================= تطبیق درگاه ================= */
function ReconcileTab({ all }: { all: Order[] }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<ReconcileResult | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const scope = useMemo(
    () => all.filter((o) => o.payment === 'درگاه آنلاین' && ['completed', 'processing', 'refunded'].includes(o.status)),
    [all],
  );

  const run = (value: string) => {
    const rows = parseSettlementCsv(value);
    if (!rows.length) {
      setError('ستون «کد پیگیری» و «مبلغ» پیدا نشد. فایل تسویه درگاه (CSV یا اکسل خروجی‌گرفته‌شده به CSV) را انتخاب کنید.');
      setResult(null);
      return;
    }
    setError('');
    setResult(reconcile(rows, scope));
  };

  const downloadSample = () => {
    const blob = new Blob(['\uFEFF' + buildSampleSettlementCsv(all)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample-settlement.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const estFee = result ? result.matchedTotal * 0.01 : 0;
  const feeShown = result ? (result.hasFeeColumn ? result.feeTotal : estFee) : 0;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><ArrowLeftRight size={17} /> تطبیق تسویه درگاه با سفارش‌ها</span>}
          sub="مغایرت بین فایل تسویه زرین‌پال/زیبال و سفارش‌های فروشگاه را پیدا کنید"
        />
        <div className="card-bd">
          <p className="muted-text" style={{ fontSize: 13.5, lineHeight: 1.9 }}>
            از پنل درگاه، گزارش تراکنش‌ها را CSV بگیرید (ستون‌های «کد پیگیری» و «مبلغ» لازم است) و اینجا بگذارید.
            سیستم با کد رهگیری سفارش‌ها تطبیق می‌دهد و سه نوع مغایرت را جدا می‌کند: تراکنش بدون سفارش، سفارش بدون تراکنش و اختلاف مبلغ.
            برای آشنایی اول، فایل نمونه را دانلود و اجرا کنید.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
            <button className="btn btn-soft btn-sm" onClick={downloadSample}><Download size={15} /> دانلود فایل نمونه تسویه</button>
            <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}><Upload size={15} /> انتخاب فایل CSV تسویه</button>
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const t = await f.text();
                setText(t.slice(0, 200000));
                run(t);
              }} />
          </div>
          <textarea
            className="input" rows={6} dir="ltr" style={{ width: '100%', marginTop: 14, textAlign: 'left', fontFamily: 'ui-monospace,monospace', fontSize: 12 }}
            placeholder="یا محتوای CSV تسویه را اینجا بچسبانید…"
            value={text} onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} disabled={!text.trim()} onClick={() => run(text)}>
            اجرای تطبیق
          </button>
          {error && <p style={{ color: 'var(--red)', fontSize: 13, marginTop: 12 }}>{error}</p>}
          <p className="muted-text" style={{ fontSize: 12, marginTop: 10 }}>
            مبنای تطبیق: کد رهگیری (IR…) سفارش‌ها و شناسه سفارش. اختلاف کمتر از ۱٬۰۰۰ تومان «برابر» فرض می‌شود. فایل تسویه معمولاً مال یک بازه است؛ «سفارش بدون تراکنش» فقط در همان بازه زمانیِ تراکنش‌های فایل شمرده می‌شود (از {num(scope.length)} سفارش پرداخت‌درگاهی داده شما).
          </p>
        </div>
      </div>

      {result && (
        <>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(185px,1fr))', marginBottom: 0 }}>
            <Stat label="تراکنش تطبیق‌خورده" value={`${num(result.matched.length)} عدد`} sub={moneyFull(result.matchedTotal)} />
            <Stat label="اختلاف مبلغ" value={`${num(result.amountMismatch.length)} مورد`} sub={result.amountMismatch.length ? moneyFull(result.amountMismatch.reduce((s, m) => s + Math.abs(m.diff), 0)) : 'بدون اختلاف'} />
            <Stat label="سفارش بدون تراکنش" value={`${num(result.onlyInStore.length)} مورد`} sub="در درگاه اثری ازشان نیست" />
            <Stat label="تراکنش بدون سفارش" value={`${num(result.onlyInGateway.length)} مورد`} sub="در فروشگاه پیدا نشد" />
            <Stat label={result.hasFeeColumn ? 'جمع کارمزد درگاه' : 'کارمزد (برآورد ۱٪)'} value={money(feeShown)} sub={`خالص مورد انتظار: ${money(result.matchedTotal - feeShown)}`} />
          </div>

          {result.amountMismatch.length > 0 && (
            <div className="card">
              <CardHeader title="اختلاف مبلغ تراکنش و سفارش" />
              <div className="table-wrap"><table className="tbl" style={{ minWidth: 560 }}>
                <thead><tr><th>شناسه سفارش</th><th>مبلغ سفارش (تومان)</th><th>مبلغ درگاه (تومان)</th><th>اختلاف</th></tr></thead>
                <tbody>
                  {result.amountMismatch.slice(0, 15).map((m) => (
                    <tr key={m.order.id}>
                      <td className="num">{m.order.id}</td>
                      <td className="num">{num(m.order.total)}</td>
                      <td className="num">{num(m.gwAmount)}</td>
                      <td className="num" style={{ color: 'var(--red)', fontWeight: 800 }}>{num(m.diff)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          )}

          {result.onlyInStore.length > 0 && (
            <div className="card">
              <CardHeader title="سفارش‌هایی که در فایل تسویه نیستند" sub="اگر فروشگاه آن‌ها را «تکمیل‌شده» نشان می‌دهد و در درگاه نیستند، پولشان نیامده است" />
              <div className="table-wrap"><table className="tbl" style={{ minWidth: 560 }}>
                <thead><tr><th>شناسه سفارش</th><th>تاریخ</th><th>مبلغ (تومان)</th><th>وضعیت</th></tr></thead>
                <tbody>
                  {result.onlyInStore.slice(0, 15).map((o) => (
                    <tr key={o.id}>
                      <td className="num">{o.id}</td><td>{faShortDate(o.ts)}</td><td className="num">{num(o.total)}</td><td className="muted">{o.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {result.onlyInStore.length > 15 && <p className="muted-text" style={{ fontSize: 12.5, padding: '10px 18px 0' }}>و {num(result.onlyInStore.length - 15)} مورد دیگر…</p>}
            </div>
          )}

          {result.onlyInGateway.length > 0 && (
            <div className="card">
              <CardHeader title="تراکنش‌هایی که سفارش ندارند" sub="پول آمده ولی سفارشش در فروشگاه نیست؛ احتمالاً خرید حضوری یا سفارش حذف‌شده" />
              <div className="table-wrap"><table className="tbl" style={{ minWidth: 520 }}>
                <thead><tr><th>کد پیگیری درگاه</th><th>مبلغ (تومان)</th><th>تاریخ فایل</th></tr></thead>
                <tbody>
                  {result.onlyInGateway.slice(0, 15).map((r, i) => (
                    <tr key={i}><td className="num" dir="ltr" style={{ textAlign: 'right' }}>{r.tracking}</td><td className="num">{num(r.amount)}</td><td className="muted">{r.dateRaw || '—'}</td></tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ================= مشتری ۳۶۰ ================= */
function ProfileTab({ all }: { all: Order[] }) {
  const tops = useMemo(() => topCustomers(all), [all]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const selId = selected ?? tops[0]?.id ?? null;
  const profile = useMemo(() => (selId !== null ? customerProfile(selId, all) : null), [selId, all]);
  const filtered = tops.filter((c) => c.name.includes(query.trim())).slice(0, 14);
  const maxMonth = Math.max(1, ...(profile?.monthly.map((m) => m.amount) ?? [1]));

  return (
    <div className="grid-2eq" style={{ alignItems: 'start' }}>
      <div className="card">
        <CardHeader title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><User size={17} /> انتخاب مشتری</span>} sub="بزرگ‌ترین مشتریان از نظر مبلغ خرید" />
        <div className="card-bd" style={{ paddingTop: 4 }}>
          <div className="search-box" style={{ marginBottom: 12 }}>
            <Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="جستجوی نام مشتری…" aria-label="جستجوی مشتری" />
          </div>
          {filtered.map((c) => (
            <button key={c.id} onClick={() => setSelected(c.id)}
              className="cr-cust-row" style={{ background: c.id === selId ? 'var(--card-soft)' : 'transparent' }}>
              <span style={{ fontWeight: 700, fontSize: 13.5 }}>{c.name}</span>
              <span className="muted-text" style={{ fontSize: 12 }}>{num(c.orders)} سفارش · {compactToman(c.spent)} تومان</span>
            </button>
          ))}
          {filtered.length === 0 && <p className="empty-state">مشتری‌ای پیدا نشد</p>}
        </div>
      </div>

      <div className="card">
        {profile ? (
          <>
            <CardHeader
              title={profile.name}
              sub={`${profile.province} · اولین خرید ${faDate(profile.firstTs)} · آخرین خرید ${num(profile.recencyDays)} روز پیش`}
              right={<span className="tag" style={{ background: 'rgba(0,113,227,.1)', color: 'var(--primary)', fontWeight: 800 }}>{SEG_LABELS[profile.seg]}</span>}
            />
            <div className="card-bd">
              <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', marginBottom: 14 }}>
                <div><div className="k">مجموع خرید</div><div className="v" style={{ fontSize: 17 }}>{money(profile.totalSpent)}</div></div>
                <div><div className="k">سود ساخته‌شده</div><div className="v" style={{ fontSize: 17 }}>{money(profile.totalProfit)}</div></div>
                <div><div className="k">تعداد سفارش</div><div className="v" style={{ fontSize: 17 }}>{num(profile.ordersCount)}</div></div>
                <div><div className="k">میانگین سبد</div><div className="v" style={{ fontSize: 17 }}>{money(profile.avgBasket)}</div></div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
                <span className="tag">دسته محبوب: {profile.topCategory}</span>
                <span className="tag">کانال اصلی: {profile.topChannel}</span>
                <span className="tag">پرداخت معمول: {profile.topPayment}</span>
              </div>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>روند خرید ۱۲ ماه اخیر</div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 110 }} dir="ltr">
                {profile.monthly.map((m, i) => (
                  <div key={i} style={{ flex: 1, textAlign: 'center' }}>
                    <div className="cash-bar" title={`${m.label}: ${money(m.amount)}`}
                      style={{ height: `${Math.max(2, (m.amount / maxMonth) * 78)}px`, width: '100%', background: 'var(--primary)', opacity: 0.9, borderRadius: '6px 6px 0 0' }} />
                    <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 5 }}>{m.label.split(' ')[0]}</div>
                  </div>
                ))}
              </div>
              <div style={{ fontWeight: 800, fontSize: 13.5, margin: '18px 0 8px' }}>کالاهای همیشگی</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {profile.frequentItems.map((it) => (
                  <span key={it.name} className="tag">{it.name} × {num(it.qty)}</span>
                ))}
              </div>
              <div style={{ fontWeight: 800, fontSize: 13.5, margin: '18px 0 8px' }}>آخرین سفارش‌ها</div>
              <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 12 }}>
                <table className="tbl" style={{ minWidth: 420 }}>
                  <thead><tr><th>شناسه</th><th>تاریخ</th><th>اقلام</th><th>مبلغ</th></tr></thead>
                  <tbody>
                    {profile.lastOrders.map((o) => (
                      <tr key={o.id}><td className="num">{o.id}</td><td>{faShortDate(o.ts)}</td><td className="num">{num(o.items)}</td><td className="num">{num(o.total)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <div className="card-bd"><p className="empty-state">مشتری‌ای انتخاب نشده است</p></div>
        )}
      </div>
    </div>
  );
}

/* ================= کوپن و کمپین ================= */
function CouponsTab({ cur }: { cur: Order[] }) {
  const cs = useMemo(() => couponStats(cur), [cur]);
  const revTotal = cs.rows.reduce((s, r) => s + r.revenue, 0);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', marginBottom: 0 }}>
        <Stat label="سفارش‌های با کوپن" value={`${num(cs.totalUses)} سفارش`} sub={`${faPct(cs.withCouponShare)} از سفارش‌های دوره`} />
        <Stat label="مجموع تخفیف اعطایی" value={money(cs.totalDiscount)} sub="سودی که برای ساخت این فروش‌ها دادیم" />
        <Stat label="میانگین سبد بدون کوپن" value={money(cs.baselineAvgBasket)} sub="مبنای مقایسه سبد کوپنی‌ها" />
        <Stat label="فروش ساخته‌شده با کوپن" value={money(revTotal)} sub="مبلغ سفارش‌های دارای کد تخفیف" />
      </div>
      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><TicketPercent size={17} /> اثربخشی هر کد تخفیف</span>}
          sub="کدام کد سبد را بزرگ کرد و کدام فقط سود را هدر داد"
        />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 700 }}>
            <thead><tr><th>کد تخفیف</th><th>استفاده</th><th>فروش ساخته‌شده</th><th>تخفیف اعطایی</th><th>میانگین سبد</th><th>سود ناخالص</th><th>جمع‌بندی</th></tr></thead>
            <tbody>
              {cs.rows.map((r) => {
                const big = r.avgBasket > cs.baselineAvgBasket * 1.15;
                const heavy = r.revenue > 0 && r.discount / r.revenue > 0.15;
                return (
                  <tr key={r.code}>
                    <td><span className="tag" dir="ltr" style={{ fontFamily: 'ui-monospace,monospace' }}>{r.code}</span></td>
                    <td className="num">{num(r.uses)}</td>
                    <td className="num">{num(r.revenue)}</td>
                    <td className="num" style={{ color: 'var(--red)' }}>{num(r.discount)}</td>
                    <td className="num" style={{ fontWeight: big ? 800 : undefined, color: big ? 'var(--green)' : undefined }}>{num(Math.round(r.avgBasket))}</td>
                    <td className="num">{num(r.profit)}</td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {big ? 'سبدساز؛ مشتری بیشتر از کد خریده' : heavy ? 'تخفیف سنگین؛ سود را می‌خورد' : 'اثر خنثی'}
                    </td>
                  </tr>
                );
              })}
              {cs.rows.length === 0 && <tr><td colSpan={7} className="empty-state">در این دوره کوپنی استفاده نشده است</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card-bd" style={{ paddingTop: 2 }}>
          <p className="muted-text" style={{ fontSize: 12.5 }}>
            قانون سرانگشتی: اگر میانگین سبد کوپنی از سبد بدون کوپن بزرگ‌تر نباشد، کوپن دارد سود را تبدیل به فروش نمی‌کند؛ فقط روی خریدی که قرار بود اتفاق بیفتد تخفیف می‌دهد.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ================= گزارش دوره‌ای ================= */
function DigestTab({ all, catalog, to }: { all: Order[]; catalog: Product[]; to: number }) {
  const [schedule, setSchedule] = useState(() => {
    try { return localStorage.getItem('letsvibe.digest.schedule') || 'weekly'; } catch { return 'weekly'; }
  });

  const digest = useMemo(() => {
    const last7 = all.filter((o) => o.ts >= to - 7 * 86400000 && o.ts < to);
    const prev7 = all.filter((o) => o.ts >= to - 14 * 86400000 && o.ts < to - 7 * 86400000);
    const rev = (l: Order[]) => l.filter(isCountedRevenue).reduce((s, o) => s + o.total, 0);
    const ord = (l: Order[]) => l.filter(isCountedRevenue).length;
    const profit = (l: Order[]) => l.filter(isCountedRevenue).reduce((s, o) => s + orderGrossProfit(o), 0);
    const alerts = buildAlerts({ cur: last7, prev: prev7, all, catalog, days: 7 });
    const target = monthlyTarget(all, to);
    const topName = (l: Order[]) => {
      const m = new Map<string, number>();
      for (const o of l.filter(isCountedRevenue)) for (const it of o.items) m.set(it.name, (m.get(it.name) ?? 0) + it.unitPrice * it.qty);
      return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';
    };
    return { rev: rev(last7), prevRev: rev(prev7), ord: ord(last7), prevOrd: ord(prev7), profit: profit(last7), top: topName(last7), alerts, target };
  }, [all, catalog, to]);

  const delta = pctChange(digest.rev, digest.prevRev);
  const shareText = [
    'خلاصه هفتگی فروشگاه لِتس‌وایب',
    `${faDate(to - 7 * 86400000)} تا ${faDate(to)}`,
    `فروش خالص: ${money(digest.rev)} (${faPct(delta)} نسبت به هفته قبل)`,
    `سفارش: ${toFa(digest.ord)} عدد`,
    `سود ناخالص: ${money(digest.profit)}`,
    `پرفروش‌ترین کالا: ${digest.top}`,
    `پیشرفت هدف ماه: ${faPct(digest.target.progressPct)}`,
    digest.alerts.length ? `هشدارهای فعال: ${toFa(digest.alerts.length)} مورد — مهم‌ترین: ${digest.alerts[0].title}` : 'هشدار فعالی نیست.',
  ].join('\n');

  const saveSchedule = (v: string) => {
    setSchedule(v);
    try { localStorage.setItem('letsvibe.digest.schedule', v); } catch { /* ignore */ }
  };

  const download = () => {
    const blob = new Blob(['\uFEFF' + shareText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'weekly-digest.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><CalendarClock size={17} /> خلاصه هفتگی آماده ارسال</span>}
          sub="بسته گزارش خودکار هفته اخیر در برابر هفته قبل"
          right={
            <select className="input" style={{ width: 170 }} value={schedule} onChange={(e) => saveSchedule(e.target.value)} aria-label="زمان‌بندی گزارش">
              <option value="daily">ارسال روزانه</option>
              <option value="weekly">ارسال هفتگی</option>
              <option value="monthly">ارسال ماهانه</option>
              <option value="off">خاموش</option>
            </select>
          }
        />
        <div className="card-bd">
          <div className="cr-digest">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <b>گزارش هفته اخیر فروشگاه</b>
              <span className="muted-text" style={{ fontSize: 12.5 }}>{faDate(to - 7 * 86400000)} تا {faDate(to)}</span>
            </div>
            <div className="kv-grid" style={{ border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden', marginTop: 14 }}>
              <div><div className="k">فروش خالص هفته</div><div className="v">{money(digest.rev)}</div>
                <div className="kpi-foot" style={{ color: delta >= 0 ? 'var(--green)' : 'var(--red)', fontWeight: 700 }}>{`${delta >= 0 ? '+' : '−'}${faPct(Math.abs(delta))} نسبت به هفته قبل`}</div></div>
              <div><div className="k">سفارش‌ها</div><div className="v">{num(digest.ord)} <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>عدد</span></div></div>
              <div><div className="k">سود ناخالص</div><div className="v">{money(digest.profit)}</div></div>
              <div><div className="k">پیشرفت هدف {digest.target.monthLabel}</div><div className="v">{faPct(digest.target.progressPct)}</div></div>
            </div>
            <p className="muted-text" style={{ fontSize: 13, marginTop: 12 }}>
              پرفروش‌ترین کالای هفته: <b style={{ color: 'var(--ink)' }}>{digest.top}</b>
              {digest.alerts.length ? ` · ${num(digest.alerts.length)} هشدار فعال (مهم‌ترین: ${digest.alerts[0].title})` : ' · هشدار فعالی نیست.'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 18 }}>
            <a className="btn btn-primary btn-sm" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
              <Send size={15} /> ارسال در واتساپ
            </a>
            <a className="btn btn-ghost btn-sm" href={`https://t.me/share/url?url=&text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
              <Send size={15} /> ارسال در تلگرام
            </a>
            <button className="btn btn-ghost btn-sm" onClick={download}><Download size={15} /> دانلود خلاصه (متنی)</button>
            <button className="btn btn-ghost btn-sm" onClick={() => window.print()}><Printer size={15} /> چاپ</button>
          </div>
          <div className="alert-box" style={{ marginTop: 16, background: 'var(--card-soft)', color: 'var(--ink-2)' }}>
            <Info size={17} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              زمان‌بندی انتخاب‌شده ذخیره می‌شود. در نسخه متصل به سرور همین خلاصه خودکار به ایمیل/تلگرام مدیر ارسال می‌شود؛
              در حالت فعلی مرورگر، بسته گزارش آماده است تا هر وقت خواستید یک‌کلیکه ارسال یا بایگانی کنید.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ================= چند فروشگاه ================= */
function StoresTab({ source, storeId, now, from, to, onActivateStore }: {
  source: Props['source']; storeId: string; now: number; from: number; to: number; onActivateStore: (id: string) => void;
}) {
  const rows = useMemo(() => compareStores(now, from, to), [now, from, to]);
  const [a, b] = rows;
  const row = (label: string, va: number, vb: number, fmt: (n: number) => string) => ({ label, va, vb, fmt });

  const metrics = a && b ? [
    row('فروش خالص دوره', a.revenue, b.revenue, (n) => moneyFull(n)),
    row('تعداد سفارش', a.orders, b.orders, (n) => num(n)),
    row('میانگین مبلغ سفارش', Math.round(a.aov), Math.round(b.aov), (n) => moneyFull(n)),
    row('سود ناخالص کالا', a.profit, b.profit, (n) => moneyFull(n)),
    row('مشتری یکتا', a.customers, b.customers, (n) => num(n)),
    row('نرخ برگشتی', a.refundRate, b.refundRate, (n) => faPct(n)),
  ] : [];

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Store size={17} /> مقایسه فروشگاه‌ها</span>}
          sub="عملکرد دو فروشگاه در بازه انتخاب‌شده، کنار هم"
        />
        <div className="table-wrap">
          <table className="tbl" style={{ minWidth: 640 }}>
            <thead>
              <tr>
                <th>شاخص</th>
                {rows.map((r) => (
                  <th key={r.id}>
                    {r.name}
                    {r.id === storeId && <span className="tag" style={{ marginInlineStart: 8, background: 'rgba(0,113,227,.12)', color: 'var(--primary)' }}>فعال در برنامه</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => (
                <tr key={m.label}>
                  <td style={{ fontWeight: 700 }}>{m.label}</td>
                  <td className="num" style={{ fontWeight: m.va > m.vb ? 800 : 500, color: m.va > m.vb ? 'var(--green)' : undefined }}>{m.fmt(m.va)}</td>
                  <td className="num" style={{ fontWeight: m.vb > m.va ? 800 : 500, color: m.vb > m.va ? 'var(--green)' : undefined }}>{m.fmt(m.vb)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-bd" style={{ paddingTop: 4 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {STORES.map((s) => (
              <button key={s.id} className="btn btn-ghost btn-sm" disabled={s.id === storeId || source !== 'demo'} onClick={() => onActivateStore(s.id)}>
                {s.id === storeId ? 'فروشگاه جاری' : `فعال‌سازی: ${s.name}`}
              </button>
            ))}
          </div>
          <p className="muted-text" style={{ fontSize: 12.5, marginTop: 12, lineHeight: 1.8 }}>
            {source === 'demo'
              ? 'در حالت نمایشی هر فروشگاه داده نمونه مستقل خود را دارد و با «فعال‌سازی» کل برنامه روی همان فروشگاه می‌رود. در اتصال واقعی ووکامرس، هر فروشگاه با آدرس و کلید API خودش وصل می‌شود و این مقایسه روی داده واقعی انجام می‌شود.'
              : 'الان فروشگاه واقعی‌تان به ووکامرس وصل است؛ فعال‌سازی فروشگاه دوم فقط در حالت نمایشی ممکن است. مقایسه بالا روی داده نمونه تولیدشده برای هر دو فروشگاه محاسبه شده است.'}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ================= پرسش از داده ================= */
const SAMPLE_QS = [
  'چرا فروش این دوره کم شد؟',
  'بهترین مشتری من کیست؟',
  'پرفروش‌ترین محصول کدام است؟',
  'برگشتی‌های این دوره چقدر است؟',
  'کدام کالا رو به اتمام است؟',
  'کدام کوپن بیشترین فروش را ساخت؟',
  'سود این دوره چقدر است؟',
  'پیش‌بینی ۳۰ روز آینده چقدر است؟',
  'فروش امروز چقدر است؟',
];

function AskTab({ cur, prev, all, catalog, from, to, days }: { cur: Order[]; prev: Order[]; all: Order[]; catalog: Product[]; from: number; to: number; days: number }) {
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<AskAnswer>(() => answerQuestion('', { cur, prev, all, catalog, from, to, days }));

  const ask = (text: string) => {
    if (!text.trim()) return;
    setAnswer(answerQuestion(text, { cur, prev, all, catalog, from, to, days }));
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card">
        <CardHeader
          title={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><MessageCircle size={17} /> پرسش از داده فروشگاه</span>}
          sub="سؤال فارسی بپرسید؛ پاسخ از روی سفارش‌های واقعی شما محاسبه می‌شود"
        />
        <div className="card-bd">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {SAMPLE_QS.map((s) => (
              <button key={s} className="tag cr-chip" onClick={() => { setQ(s); ask(s); }}>{s}</button>
            ))}
          </div>
          <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); ask(q); }}>
            <input className="input" style={{ flex: 1, minWidth: 240 }} placeholder="مثلاً: چرا فروش این دوره کم شد؟"
              value={q} onChange={(e) => setQ(e.target.value)} aria-label="پرسش شما از داده" />
            <button className="btn btn-primary btn-sm" type="submit"><Send size={15} /> بپرس</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-bd">
          <div style={{ fontWeight: 900, fontSize: 17, marginBottom: 10 }}>{answer.title}</div>
          {answer.paragraphs.map((p, i) => (
            <p key={i} className="muted-text" style={{ fontSize: 14, lineHeight: 1.9, marginBottom: 8 }}>{p}</p>
          ))}
          {answer.table && (
            <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 12, marginTop: 12 }}>
              <table className="tbl" style={{ minWidth: 480 }}>
                <thead><tr>{answer.table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {answer.table.rows.map((r, i) => (
                    <tr key={i}>{r.map((c, j) => <td key={j} className={j > 0 ? 'num' : undefined} style={j === 0 ? { fontWeight: 600 } : undefined}>{c}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
