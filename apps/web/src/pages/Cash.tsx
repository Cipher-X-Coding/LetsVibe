import { useCallback, useState } from 'react';
import { api, currencyName, type Cash, type CashReport, type Workspace } from '../api';
import { DatePicker, jalaliText } from '../DatePicker';
import { amountIn, Figure, number, useLive } from '../Filters';
import { Field, Form, Glide, Help, Select, Status } from '../ui';

const PERIODS = [['month', 'این ماه'], ['last', 'ماه قبل'], ['all', 'از ابتدا']] as const;
const KINDS = [['expense', 'هزینه'], ['purchase', 'خرید کالا']] as const;
const REPEATS = [[0, 'یک‌بار'], [1, 'هر ماه']] as const;

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const digits = (text: string) => text.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[^0-9]/g, '');
const monthName = (iso: string) => jalaliText(iso).split(' ').slice(1).join(' ');

function Add({ path, money, done }: { path: string; money: string; done: () => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'expense' | 'purchase'>('expense');
  const [monthly, setMonthly] = useState(0);
  const [date, setDate] = useState(today);
  return (
    <Form submit="ثبت" onSubmit={async () => {
      await api(`${path}/entries`, 'POST', { title, amount: Number(amount), kind, monthly: monthly === 1, date });
      setTitle('');
      setAmount('');
      await done();
    }}>
      <Field label={kind === 'purchase' ? 'چه خریدی؟' : 'بابت'} placeholder={kind === 'purchase' ? 'مثلاً محمولهٔ پاییز' : 'مثلاً اجاره، حقوق، تبلیغات'}
        value={title} maxLength={80} required onChange={(e) => setTitle(e.target.value)} />
      <Field label={`مبلغ (${money})`} inputMode="numeric" dir="ltr" required
        value={amount && Number(amount).toLocaleString('fa-IR')} onChange={(e) => setAmount(digits(e.target.value).slice(0, 15))} />
      <div className="toolbar">
        <Select label="نوع" value={kind} options={KINDS} onChange={setKind} />
        <Select label="تکرار" value={monthly} options={REPEATS} onChange={setMonthly} />
        <DatePicker label={monthly ? 'اولین پرداخت' : 'تاریخ پرداخت'} value={date} onChange={setDate} future />
      </div>
    </Form>
  );
}

function Start({ path, since, done }: { path: string; since: string; done: () => Promise<void> }) {
  const [date, setDate] = useState(since);
  return (
    <Form submit="ذخیرهٔ تاریخ شروع" onSubmit={async () => { await api(`${path}/start`, 'PUT', { since: date }); await done(); }}>
      <p className="muted">موجودی از این روز و از صفر حساب می‌شود: فقط واریزها و پرداخت‌هایی که تاریخشان از این روز به بعد است.</p>
      <div className="toolbar"><DatePicker label="تاریخ شروع" value={date} onChange={setDate} /></div>
    </Form>
  );
}

export function CashPage({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/cash`;
  const [period, setPeriod] = useState<'month' | 'last' | 'all'>('month');
  const load = useCallback(() => api<Cash>(`${path}?period=${period}`), [path, period]);
  const { data, error, reload } = useLive(load);
  const [failed, setFailed] = useState('');
  const act = async (run: () => Promise<unknown>) => {
    try {
      await run();
      setFailed('');
      await reload();
    } catch (err) {
      setFailed((err as Error).message);
    }
  };

  const body = (d: CashReport) => {
    // Amounts are whole in Toman and Rial.
    const currency = ['IRT', 'IRR'].includes(d.currency) ? 'IR' : d.currency;
    const amount = amountIn(currency);
    const money = currencyName(d.currency);
    const figure = (v: number) => <><Figure value={v} currency={currency} /> <small>{money}</small></>;
    const p = d.profit;
    const line = (label: string, value: number, sign: '+' | '−') => (value !== 0 && (
      <li><span>{label}</span><span className="nowrap">{sign} {amount(Math.abs(value))}</span></li>
    ));
    return (
      <>
        <div className="bankcard">
          <span>موجودی نقدی</span>
          <b className={d.cash < 0 ? 'negative' : ''}><bdi>{amount(d.cash)}</bdi> <small>{money}</small></b>
          <span className="row"><span>از {jalaliText(d.since)}</span><span>در راه از درگاه‌ها: {amount(d.pending)}</span></span>
        </div>
        <div className="card trend">
          <div className="metrics">
            <div className="kpi"><span className="muted">واریزشده</span><b>{figure(d.received)}</b></div>
            <div className="kpi"><span className="muted">هزینه‌ها</span><b>{figure(d.spent.expenses)}</b></div>
            <div className="kpi"><span className="muted">خرید کالا</span><b>{figure(d.spent.purchases)}</b></div>
          </div>
        </div>

        <h2>ماه‌های پیش رو</h2>
        <div className="card">
          <ul className="ledger">
            {d.months.map((m, i) => (
              <li key={m.from}>
                <span><b>{i === 0 ? `باقی‌ماندهٔ ${monthName(m.from)}` : monthName(m.from)}</b>
                  <span className="muted block">ورودی {amount(m.incoming)} · خروجی {amount(m.outgoing)}</span></span>
                <span className="end"><span className="muted block">مانده در پایان ماه</span><b className={m.balance < 0 ? 'negative' : ''}><bdi>{amount(m.balance)}</bdi></b></span>
              </li>
            ))}
          </ul>
          <p className="muted">ورودی فقط پول فروش‌هایی است که تا الان انجام شده؛ فروش‌های آینده حساب نشده‌اند.</p>
        </div>

        <h2>درگاه‌ها</h2>
        <div className="card">
          {d.gateways.length === 0 ? <p className="muted">از تاریخ شروع هنوز پولی از درگاه‌ها نیامده است.</p> : (
            <ul className="ledger">
              {d.gateways.map((g) => (
                <li key={g.name}>
                  <span><b>{g.name}</b>
                    <span className="muted block">{g.settles ? 'تسویهٔ مرحله‌ای' : 'واریز فوری'}{g.kept > 0 && ` · کارمزد و مالیات ${amount(g.kept)}`}</span>
                    {g.next && <span className="muted block">واریز بعدی {jalaliText(g.next.date)}: {amount(g.next.amount)}</span>}</span>
                  <span className="end"><span className="muted block">واریزشده {amount(g.received)}</span>{g.pending > 0 && <b>در راه {amount(g.pending)}</b>}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">فرض شده هر درگاه طبق تنظیمات فروشگاه و سر وقت واریز کرده است. آن را در «فروشگاه‌ها»، تنظیمات فروشگاه، تعیین کنید.</p>
        </div>

        <h2>سود خالص</h2>
        <Glide className="tabs three">
          {PERIODS.map(([key, label]) => <button type="button" key={key} aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>)}
        </Glide>
        <div className="card">
          {!p.from ? <p className="muted">این بازه پیش از تاریخ شروع است.</p> : (
            <>
              <div className="row">
                <p className="muted period">{jalaliText(p.from)} تا {jalaliText(p.to!)}</p>
                <Help>
                  <p>فروش کالاها منهای قیمت خریدشان و کارمزد و مالیات درگاه، به‌اضافهٔ مبلغی که مشتری‌ها برای ارسال و خدمات داده‌اند، منهای هزینه‌های ثبت‌شده.</p>
                  <p>خرید کالا اینجا کم نمی‌شود؛ قیمت خرید هر کالا وقتی فروخته شد حساب می‌شود.</p>
                  <p>هزینه‌ای که به پیک یا پست می‌دهید را خودتان به‌عنوان هزینه ثبت کنید.</p>
                </Help>
              </div>
              <ul className="sum">
                {line('فروش کالا (با قیمت خرید معلوم)', p.sales!, '+')}
                {line('قیمت خرید همان کالاها', p.cost!, '−')}
                {line('کارمزد و مالیات درگاه‌ها', p.fee!, '−')}
                {line('مرجوعی بدون نام کالا', p.returned!, '−')}
                {line('دریافتی بابت ارسال و خدمات', p.charged!, '+')}
                {line('هزینه‌ها', p.expenses!, '−')}
                <li className="total"><span>سود خالص</span><span className={`nowrap ${p.net! < 0 ? 'negative' : ''}`}><bdi>{amount(p.net!)}</bdi> {money}</span></li>
              </ul>
              {p.unknownSales! > 0 && <p className="notice">{amount(p.unknownSales!)} {money} فروش قیمت خرید ندارد و در این سود نیامده است.</p>}
            </>
          )}
        </div>

        <h2>هزینه‌ها و خریدها</h2>
        <div className="card">
          <Add path={path} money={money} done={reload} />
        </div>
        {d.upcoming.length > 0 && (
          <div className="card">
            <h3>پرداخت‌های پیش رو</h3>
            <ul className="ledger">
              {d.upcoming.slice(0, 12).map((u) => (
                <li key={`${u.id}${u.date}`}><span><b>{u.title}</b><span className="muted block">{jalaliText(u.date)}</span></span><span className="nowrap">{amount(u.amount)}</span></li>
              ))}
            </ul>
          </div>
        )}
        {d.entries.length > 0 && (
          <div className="card">
            <h3>ثبت‌شده‌ها</h3>
            <ul className="ledger">
              {d.entries.map((e) => (
                <li key={e.id}>
                  <span><b>{e.title}</b>
                    <span className="muted block">{e.kind === 'purchase' ? 'خرید کالا · ' : ''}{e.monthly ? `هر ماه از ${jalaliText(e.date)}` : jalaliText(e.date)}{e.until && ` تا ${jalaliText(e.until)}`}</span></span>
                  <span className="end">
                    <span className="block nowrap">{amount(e.amount)}</span>
                    {e.monthly && !e.until && (
                      <button type="button" className="ghost" onClick={() => { if (confirm(`پرداخت ماهانهٔ «${e.title}» از فردا متوقف شود؟`)) void act(() => api(`${path}/entries/${e.id}`, 'PATCH', { until: today() })); }}>پایان</button>
                    )}
                    <button type="button" className="ghost danger" onClick={() => { if (confirm(`«${e.title}» حذف شود؟ پرداخت‌های گذشتهٔ آن هم از حساب برداشته می‌شود.`)) void act(() => api(`${path}/entries/${e.id}`, 'DELETE')); }}>حذف</button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <details className="card">
          <summary>تاریخ شروع: {jalaliText(d.since)}</summary>
          <Start path={path} since={d.since} done={reload} />
        </details>
      </>
    );
  };

  return (
    <>
      <div className="row head"><h1>موجودی نقدی</h1></div>
      <Status error={error || failed} loading={!data} />
      {data && (data.since === null
        ? <div className="card"><h2>از چه تاریخی حساب کنیم؟</h2><Start path={path} since={today()} done={reload} /></div>
        : body(data))}
    </>
  );
}
