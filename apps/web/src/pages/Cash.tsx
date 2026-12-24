import { useCallback, useState } from 'react';
import { api, currencyName, type Cash, type CashReport, type Cheque, type Workspace } from '../api';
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
      <Money label={`مبلغ (${money})`} value={amount} onChange={setAmount} />
      <div className="toolbar">
        <Select label="نوع" value={kind} options={KINDS} onChange={setKind} />
        <Select label="تکرار" value={monthly} options={REPEATS} onChange={setMonthly} />
        <DatePicker label={monthly ? 'اولین پرداخت' : 'تاریخ پرداخت'} value={date} onChange={setDate} future />
      </div>
    </Form>
  );
}

function Money({ label, value, onChange, optional }: { label: string; value: string; onChange: (v: string) => void; optional?: boolean }) {
  return (
    <Field label={label} inputMode="numeric" dir="ltr" required={!optional}
      value={value && Number(value).toLocaleString('fa-IR')} onChange={(e) => onChange(digits(e.target.value).slice(0, 15))} />
  );
}

const DIRECTIONS = [['in', 'دریافتی'], ['out', 'پرداختی']] as const;

function AddCheque({ path, money, done }: { path: string; money: string; done: () => Promise<void> }) {
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [cost, setCost] = useState('');
  const [party, setParty] = useState('');
  const [num, setNum] = useState('');
  const [kind, setKind] = useState<'expense' | 'purchase'>('purchase');
  const [issued, setIssued] = useState(today);
  const [due, setDue] = useState('');
  const taken = direction === 'in';
  return (
    <Form submit="ثبت چک" onSubmit={async () => {
      if (!due) throw new Error('تاریخ سررسید را انتخاب کنید');
      await api(`${path}/cheques`, 'POST', {
        direction, amount: Number(amount), party, number: num, issued, due,
        ...(taken ? { cost: cost ? Number(cost) : null } : { kind }),
      });
      setAmount('');
      setCost('');
      setParty('');
      setNum('');
      setDue('');
      await done();
    }}>
      <Glide className="tabs">
        {DIRECTIONS.map(([key, label]) => <button type="button" key={key} aria-pressed={direction === key} onClick={() => setDirection(key)}>چک {label}</button>)}
      </Glide>
      <Money label={`مبلغ (${money})`} value={amount} onChange={setAmount} />
      <Field label={taken ? 'از چه کسی' : 'در وجه'} value={party} maxLength={80} required onChange={(e) => setParty(e.target.value)} />
      <Field label="شمارهٔ چک (اختیاری)" value={num} maxLength={30} onChange={(e) => setNum(e.target.value)} />
      {taken && <Money label="قیمت خرید کالای این چک (اختیاری، برای سود)" value={cost} onChange={setCost} optional />}
      <div className="toolbar">
        {!taken && <Select label="بابت" prefix="بابت: " value={kind} options={KINDS} onChange={setKind} />}
        <DatePicker label={taken ? 'تاریخ دریافت' : 'تاریخ صدور'} value={issued} onChange={setIssued} />
        <DatePicker label="سررسید" value={due} onChange={setDue} future />
      </div>
    </Form>
  );
}

const STATES = { pending: 'در جریان', cleared: 'پاس شد', bounced: 'برگشت خورد', spent: 'خرج شد' } as const;

/** Passing a taken cheque on to someone else. */
function Spend({ done }: { done: (to: string, kind: 'expense' | 'purchase') => Promise<void> }) {
  const [to, setTo] = useState('');
  const [kind, setKind] = useState<'expense' | 'purchase'>('purchase');
  return (
    <Form submit="ثبت" onSubmit={() => done(to, kind)}>
      <Field label="چک را به چه کسی دادید؟" value={to} maxLength={80} required onChange={(e) => setTo(e.target.value)} />
      <div className="toolbar"><Select label="بابت" prefix="بابت: " value={kind} options={KINDS} onChange={setKind} /></div>
    </Form>
  );
}

function ChequeRow({ cheque: c, today: now, amount, settle, remove }: {
  cheque: Cheque; today: string; amount: (v: number) => string;
  settle: (body: object) => Promise<void>; remove: () => void;
}) {
  const [spending, setSpending] = useState(false);
  const late = c.status === 'pending' && c.due < now;
  return (
    <li className="cheque">
      <div className="row">
        <span><b>{c.direction === 'in' ? 'از' : 'به'} {c.party}</b>
          <span className="muted block">{c.direction === 'in' ? 'دریافتی' : 'پرداختی'}{c.number && ` · شمارهٔ ${c.number}`} · سررسید {jalaliText(c.due)}</span></span>
        <span className="end">
          <b className="block nowrap">{amount(c.amount)}</b>
          <span className={`badge ${late ? 'negative' : ''}`}>{late ? 'سررسید گذشته' : STATES[c.status]}</span>
        </span>
      </div>
      {c.spentTo && <span className="muted">به {c.spentTo} داده شد ({c.spentKind === 'purchase' ? 'خرید کالا' : 'هزینه'})</span>}
      <div className="actions">
        {c.status === 'pending' ? (
          <>
            <button type="button" onClick={() => void settle({ status: 'cleared' })}>پاس شد</button>
            <button type="button" onClick={() => { if (confirm(`چک ${c.party} برگشت خورده است؟`)) void settle({ status: 'bounced' }); }}>برگشت خورد</button>
            {c.direction === 'in' && <button type="button" aria-expanded={spending} onClick={() => setSpending(!spending)}>خرج کردم</button>}
          </>
        ) : (
          <>
            {c.status === 'spent' && <button type="button" onClick={() => { if (confirm(`چک ${c.party} برگشت خورده است؟`)) void settle({ status: 'bounced' }); }}>برگشت خورد</button>}
            <button type="button" className="ghost" onClick={() => void settle({ status: 'pending' })}>برگرداندن به «در جریان»</button>
          </>
        )}
        <button type="button" className="ghost danger" onClick={remove}>حذف</button>
      </div>
      {spending && c.status === 'pending' && <Spend done={(spentTo, spentKind) => settle({ status: 'spent', spentTo, spentKind })} />}
    </li>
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
  const [tab, setTab] = useState<'summary' | 'cheques' | 'payments'>('summary');
  const [finished, setFinished] = useState(false);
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
          {(d.waiting.in > 0 || d.waiting.out > 0) && (
            <span className="row"><span>چک دریافتی: {amount(d.waiting.in)}</span><span>چک پرداختی: {amount(d.waiting.out)}</span></span>
          )}
        </div>
        {d.waiting.overdue > 0 && (
          <p className="notice">سررسید {number(d.waiting.overdue)} چک گذشته است. در بخش «چک‌ها» بزنید پاس شد یا برگشت خورد.</p>
        )}
        <Glide className="tabs three">
          {([['summary', 'خلاصه'], ['cheques', 'چک‌ها'], ['payments', 'هزینه و خرید']] as const).map(([key, label]) => (
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}
        </Glide>
        {tab === 'summary' && summary()}
        {tab === 'cheques' && chequeList()}
        {tab === 'payments' && payments()}
        <details className="card">
          <summary>تاریخ شروع: {jalaliText(d.since)}</summary>
          <Start path={path} since={d.since} done={reload} />
        </details>
      </>
    );

    function chequeList() {
      const listed = d.cheques.filter((c) => (c.status !== 'pending') === finished);
      if (finished) listed.reverse();
      return (
        <>
          <div className="card"><AddCheque path={path} money={money} done={reload} /></div>
          <Glide className="tabs">
            <button type="button" aria-pressed={!finished} onClick={() => setFinished(false)}>در جریان</button>
            <button type="button" aria-pressed={finished} onClick={() => setFinished(true)}>تعیین‌تکلیف‌شده</button>
          </Glide>
          <div className="card">
            {listed.length === 0 ? <p className="muted">چکی اینجا نیست.</p> : (
              <ul className="ledger">
                {listed.map((c) => (
                  <ChequeRow key={c.id} cheque={c} today={d.today} amount={amount}
                    settle={(body) => act(() => api(`${path}/cheques/${c.id}`, 'PATCH', body))}
                    remove={() => { if (confirm(`چک ${c.party} حذف شود؟ اثرش هم از حساب برداشته می‌شود.`)) void act(() => api(`${path}/cheques/${c.id}`, 'DELETE')); }} />
                ))}
              </ul>
            )}
            <p className="muted">چک فقط وقتی «پاس شد» بزنید در موجودی حساب می‌شود. چک‌های در جریان در ماه سررسیدشان در «خلاصه» دیده می‌شوند.</p>
          </div>
        </>
      );
    }

    function summary() {
      return (
      <>
        <div className="card trend">
          <div className="metrics">
            <div className="kpi"><span className="muted">واریز درگاه‌ها</span><b>{figure(d.received)}</b></div>
            <div className="kpi"><span className="muted">هزینه‌ها</span><b>{figure(d.spent.expenses)}</b></div>
            <div className="kpi"><span className="muted">خرید کالا</span><b>{figure(d.spent.purchases)}</b></div>
            <div className="kpi"><span className="muted">چک‌های وصول‌شده</span><b>{figure(d.collected)}</b></div>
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
          <p className="muted">ورودی، پول فروش‌هایی است که تا الان انجام شده و چک‌های در جریان؛ فروش‌های آینده حساب نشده‌اند.</p>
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
                  <p>چک دریافتی فروشِ خارج از سایت است و در روز دریافتش حساب می‌شود؛ چک پرداختیِ هزینه در سررسیدش. چک برگشتی حساب نمی‌شود.</p>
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
                {line('فروش چکی خارج از سایت', p.chequeSales!, '+')}
                {line('قیمت خرید کالای آن', p.chequeCost!, '−')}
                {line('هزینه‌ها', p.expenses!, '−')}
                <li className="total"><span>سود خالص</span><span className={`nowrap ${p.net! < 0 ? 'negative' : ''}`}><bdi>{amount(p.net!)}</bdi> {money}</span></li>
              </ul>
              {p.unknownSales! > 0 && <p className="notice">{amount(p.unknownSales!)} {money} فروش قیمت خرید ندارد و در این سود نیامده است.</p>}
              {p.chequeUnknown! > 0 && <p className="notice">{amount(p.chequeUnknown!)} {money} فروش چکی قیمت خرید ندارد و در این سود نیامده است.</p>}
            </>
          )}
        </div>

      </>
      );
    }

    function payments() {
      return (
      <>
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
      </>
      );
    }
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
