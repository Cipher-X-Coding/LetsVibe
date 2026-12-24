import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CATEGORIES, CHEQUE_KINDS, ENTRY_KINDS, INCOMING, type Category, type ChequeKind, type EntryKind } from '../../../api/src/cash/categories';
import { AD_CHANNELS, type AdChannel } from '../../../api/src/reports/channels';
import { BankCard } from '../BankCard';
import { stamp } from '../celebrate';
import { api, currencyName, type Cash, type CashReport, type Cheque, type Workspace } from '../api';
import { ChannelField, ChannelPick, channelQuery, type Channels } from '../channels';
import { DatePicker, jalaliText } from '../DatePicker';
import { amountIn, Figure, number, useLive } from '../Filters';
import { ENTERED } from '../quick';
import { removeLater, toast, useRemoved } from '../toast';
import { Field, Form, Glide, Help, Select, Sheet, Status } from '../ui';

/** A colour for each gateway group's card, so they are told apart at a glance. */
const HUES = [188, 330, 152, 24, 268];
const AD_OPTIONS = [['', 'کانال نامشخص'], ...Object.entries(AD_CHANNELS)] as ['' | AdChannel, string][];
const PERIODS = [['month', 'این ماه'], ['last', 'ماه قبل'], ['all', 'از ابتدا']] as const;
const KINDS = Object.entries(ENTRY_KINDS) as [EntryKind, string][];
const CHEQUE_OPTIONS = Object.entries(CHEQUE_KINDS) as [ChequeKind, string][];
const PURPOSES = [['', 'فروش خارج از سایت'], ['loan', 'دریافت وام'], ['capital', 'آوردهٔ سرمایه']] as const;
const CATEGORY_OPTIONS = Object.entries(CATEGORIES) as [Category, string][];
const PAYMENTS = [['now', 'نقدی'], ['later', 'نسیه']] as const;
const METHODS = [['cash', 'نقد یا کارت'], ['cheque', 'چک دادم'], ['endorsed', 'چک مشتری را دادم']] as const;
const REPEATS = [[0, 'یک‌بار'], [1, 'هر ماه']] as const;

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const digits = (text: string) => text.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[^0-9]/g, '');
const monthName = (iso: string) => jalaliText(iso).split(' ').slice(1).join(' ');

interface Adding { path: string; money: string; channels: Channels; picked: string; done: () => Promise<void> }

export function AddEntry({ path, money, channels, picked, done, only }: Adding & { only?: EntryKind }) {
  const [channel, setChannel] = useState(picked === '*' ? '' : picked);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<EntryKind>(only ?? 'expense');
  const [category, setCategory] = useState<Category>('other');
  const [source, setSource] = useState<'' | AdChannel>('');
  const [monthly, setMonthly] = useState(0);
  const [date, setDate] = useState(today);
  const [payment, setPayment] = useState<'now' | 'later'>('now');
  const [party, setParty] = useState('');
  const [due, setDue] = useState('');
  const [vat, setVat] = useState('');
  const buying = kind === 'expense' || kind === 'purchase' || kind === 'asset';
  const later = buying && payment === 'later';
  return (
    <Form submit="ثبت" saved="ثبت شد" onSubmit={async () => {
      if (later && !due) throw new Error('موعد پرداخت را انتخاب کنید');
      await api(`${path}/entries`, 'POST', {
        title, amount: Number(amount), kind, category: kind === 'expense' ? category : '', monthly: !later && monthly === 1, date, channel, source: kind === 'expense' && category === 'ads' ? source : '',
        ...(buying ? { party, vat: Number(vat) } : {}), ...(later ? { due } : {}),
      });
      setTitle('');
      setAmount('');
      setParty('');
      setDue('');
      setVat('');
      await done();
    }}>
      <div className="toolbar">
        {!only && <Select label="نوع" value={kind} options={KINDS} onChange={setKind} />}
        {kind === 'expense' && <Select label="دسته" prefix="دسته: " value={category} options={CATEGORY_OPTIONS} onChange={setCategory} />}
        {kind === 'expense' && category === 'ads' && <Select label="کانال تبلیغ" prefix="کانال: " value={source} options={AD_OPTIONS} onChange={setSource} />}
        <ChannelField channels={channels} value={channel} onChange={setChannel} />
        {buying && <Select label="پرداخت" prefix="پرداخت: " value={payment} options={PAYMENTS} onChange={setPayment} />}
        {!later && <Select label="تکرار" value={monthly} options={REPEATS} onChange={setMonthly} />}
      </div>
      <Field label="بابت" placeholder={kind === 'purchase' ? 'مثلاً محمولهٔ پاییز' : kind === 'expense' ? 'مثلاً اجارهٔ انبار' : 'شرح کوتاه'}
        value={title} maxLength={80} required onChange={(e) => setTitle(e.target.value)} />
      <Money label={`مبلغ (${money})`} value={amount} onChange={setAmount} />
      {buying && <Field label={later ? 'از چه کسی نسیه خریدید؟' : 'طرف حساب (اختیاری)'} value={party} maxLength={80} required={later} onChange={(e) => setParty(e.target.value)} />}
      {buying && <Money label="مالیات بر ارزش افزودهٔ داخل این مبلغ (اختیاری)" value={vat} onChange={setVat} optional />}
      <div className="toolbar">
        <DatePicker label={later ? 'تاریخ خرید' : monthly ? 'اولین پرداخت' : 'تاریخ'} value={date} onChange={setDate} future />
        {later && <DatePicker label="موعد پرداخت" value={due} onChange={setDue} future />}
      </div>
    </Form>
  );
}

/** Paying off what was bought on account, wholly or partly. */
function Pay({ owed, money, done }: { owed: number; money: string; done: (body: object) => Promise<void> }) {
  const [amount, setAmount] = useState(String(Math.round(owed)));
  const [method, setMethod] = useState<'cash' | 'cheque' | 'endorsed'>('cash');
  const [due, setDue] = useState('');
  return (
    <Form submit="ثبت پرداخت" onSubmit={async () => {
      if (method === 'cheque' && !due) throw new Error('سررسید چک را انتخاب کنید');
      await done({ method, ...(Number(amount) < Math.round(owed) ? { amount: Number(amount) } : {}), ...(method === 'cheque' ? { due } : {}) });
    }}>
      <Money label={`مبلغ پرداخت (${money})`} value={amount} onChange={setAmount} />
      <div className="toolbar">
        <Select label="روش" prefix="روش: " value={method} options={METHODS} onChange={setMethod} />
        {method === 'cheque' && <DatePicker label="سررسید چک" value={due} onChange={setDue} future />}
      </div>
      {method === 'endorsed' && <p className="muted">پولی از موجودی کم نمی‌شود. چک مشتری را در بخش چک‌ها «خرج کردم» بزنید و بابتش «تسویهٔ نسیه» را انتخاب کنید.</p>}
    </Form>
  );
}

function EntryRow({ entry: e, money, channels, amount, send, remove, end }: {
  entry: CashReport['entries'][number]; money: string; channels: Channels; amount: (v: number) => string;
  send: (path: string, method: string, body?: object, stamped?: boolean) => Promise<boolean>; remove: () => void; end: () => void;
}) {
  const [paying, setPaying] = useState(false);
  const owed = e.due && !e.paidOn;
  const row = useRef<HTMLLIElement>(null);
  return (
    <li className="cheque" ref={row}>
      <div className="row">
        <span><b>{e.title}</b>
          <span className="muted block">{ENTRY_KINDS[e.kind]} · {e.monthly ? `هر ماه از ${jalaliText(e.date)}` : jalaliText(e.date)}{e.until && ` تا ${jalaliText(e.until)}`}</span></span>
        <b className="nowrap">{amount(e.amount)}</b>
      </div>
      {e.due && <span className={owed ? 'negative' : 'muted'}>{owed ? `بدهی به ${e.party}، موعد ${jalaliText(e.due)}` : `به ${e.party} پرداخت شد، ${jalaliText(e.paidOn!)}`}</span>}
      <div className="actions">
        {e.kind === 'expense' && <Select label={`دستهٔ ${e.title}`} value={e.category} options={CATEGORY_OPTIONS} onChange={(category) => void send(e.id, 'PATCH', { category })} />}
        {e.kind === 'expense' && e.category === 'ads' && <Select label={`کانال تبلیغ ${e.title}`} value={e.source} options={AD_OPTIONS} onChange={(source) => void send(e.id, 'PATCH', { source })} />}
        <ChannelField channels={channels} label={`دستهٔ درگاه ${e.title}`} value={e.channel} onChange={(channel) => void send(e.id, 'PATCH', { channel })} />
        {owed && <button type="button" aria-expanded={paying} onClick={() => setPaying(!paying)}>پرداخت</button>}
        {e.due && e.paidOn && <button type="button" className="ghost" onClick={() => { if (confirm('این پرداخت برگردانده شود؟ اگر برایش چک ثبت شده، آن را از بخش چک‌ها حذف کنید.')) void send(`${e.id}/unpay`, 'POST', {}); }}>برگرداندن پرداخت</button>}
        {e.monthly && !e.until && <button type="button" className="ghost" onClick={end}>پایان</button>}
        <button type="button" className="ghost danger" onClick={remove}>حذف</button>
      </div>
      {paying && owed && <Pay owed={e.amount} money={money} done={async (body) => {
        const down = stamp('پرداخت شد', row.current!);
        if (await send(`${e.id}/pay`, 'POST', body, true)) down();
        setPaying(false);
      }} />}
    </li>
  );
}

function Money({ label, value, onChange, optional }: { label: string; value: string; onChange: (v: string) => void; optional?: boolean }) {
  return (
    <Field label={label} inputMode="numeric" dir="ltr" required={!optional}
      value={value && Number(value).toLocaleString('fa-IR')} onChange={(e) => onChange(digits(e.target.value).slice(0, 15))} />
  );
}

const DIRECTIONS = [['in', 'دریافتی'], ['out', 'پرداختی']] as const;

export function AddCheque({ path, money, channels, picked, done }: Adding) {
  const [channel, setChannel] = useState(picked === '*' ? '' : picked);
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [cost, setCost] = useState('');
  const [party, setParty] = useState('');
  const [num, setNum] = useState('');
  const [kind, setKind] = useState<ChequeKind>('purchase');
  const [purpose, setPurpose] = useState<'' | 'loan' | 'capital'>('');
  const [category, setCategory] = useState<Category>('other');
  const [vat, setVat] = useState('');
  const [issued, setIssued] = useState(today);
  const [due, setDue] = useState('');
  const taken = direction === 'in';
  const taxed = taken ? !purpose : kind === 'purchase' || kind === 'expense' || kind === 'asset';
  return (
    <Form submit="ثبت چک" saved="چک ثبت شد" onSubmit={async () => {
      if (!due) throw new Error('تاریخ سررسید را انتخاب کنید');
      await api(`${path}/cheques`, 'POST', {
        direction, amount: Number(amount), party, number: num, issued, due, channel, vat: taxed ? Number(vat) : 0,
        ...(taken ? { kind: purpose || null, cost: !purpose && cost ? Number(cost) : null } : { kind, category: kind === 'expense' ? category : '' }),
      });
      setAmount('');
      setCost('');
      setParty('');
      setNum('');
      setDue('');
      setVat('');
      await done();
    }}>
      <Glide className="tabs">
        {DIRECTIONS.map(([key, label]) => <button type="button" key={key} aria-pressed={direction === key} onClick={() => setDirection(key)}>چک {label}</button>)}
      </Glide>
      <Money label={`مبلغ (${money})`} value={amount} onChange={setAmount} />
      <Field label={taken ? 'از چه کسی' : 'در وجه'} value={party} maxLength={80} required onChange={(e) => setParty(e.target.value)} />
      <Field label="شمارهٔ چک (اختیاری)" value={num} maxLength={30} onChange={(e) => setNum(e.target.value)} />
      {taken && !purpose && <Money label="قیمت خرید کالای این چک (اختیاری، برای سود)" value={cost} onChange={setCost} optional />}
      {taxed && <Money label="مالیات بر ارزش افزودهٔ داخل این مبلغ (اختیاری)" value={vat} onChange={setVat} optional />}
      <div className="toolbar">
        <ChannelField channels={channels} value={channel} onChange={setChannel} />
        {taken
          ? <Select label="بابت" prefix="بابت: " value={purpose} options={PURPOSES} onChange={setPurpose} />
          : <Select label="بابت" prefix="بابت: " value={kind} options={CHEQUE_OPTIONS} onChange={setKind} />}
        {!taken && kind === 'expense' && <Select label="دسته" prefix="دسته: " value={category} options={CATEGORY_OPTIONS} onChange={setCategory} />}
        <DatePicker label={taken ? 'تاریخ دریافت' : 'تاریخ صدور'} value={issued} onChange={setIssued} />
        <DatePicker label="سررسید" value={due} onChange={setDue} future />
      </div>
    </Form>
  );
}

const STATES = { pending: 'در جریان', cleared: 'پاس شد', bounced: 'برگشت خورد', spent: 'خرج شد' } as const;

/** Passing a taken cheque on to someone else. */
function Spend({ done }: { done: (body: object) => Promise<void> }) {
  const [spentTo, setTo] = useState('');
  const [spentKind, setKind] = useState<ChequeKind>('purchase');
  const [category, setCategory] = useState<Category>('other');
  return (
    <Form submit="ثبت" onSubmit={() => done({ spentTo, spentKind, category: spentKind === 'expense' ? category : '' })}>
      <Field label="چک را به چه کسی دادید؟" value={spentTo} maxLength={80} required onChange={(e) => setTo(e.target.value)} />
      <div className="toolbar">
        <Select label="بابت" prefix="بابت: " value={spentKind} options={CHEQUE_OPTIONS} onChange={setKind} />
        {spentKind === 'expense' && <Select label="دسته" prefix="دسته: " value={category} options={CATEGORY_OPTIONS} onChange={setCategory} />}
      </div>
    </Form>
  );
}

function ChequeRow({ cheque: c, today: now, channels, amount, file, settle, remove }: {
  cheque: Cheque; today: string; channels: Channels; file: (channel: string) => void; amount: (v: number) => string;
  settle: (body: object) => Promise<boolean>; remove: () => void;
}) {
  const [spending, setSpending] = useState(false);
  const late = c.status === 'pending' && c.due < now;
  const row = useRef<HTMLLIElement>(null);
  const stamped = async (body: object, text: string, bad?: boolean) => {
    // Measured first: once saved, the cheque leaves this list.
    const down = stamp(text, row.current!, bad);
    if (await settle(body)) down();
  };
  return (
    <li className="cheque" ref={row}>
      <div className="row">
        <span><b>{c.direction === 'in' ? 'از' : 'به'} {c.party}</b>
          <span className="muted block">{c.direction === 'in' ? 'دریافتی' : 'پرداختی'}{c.kind && ` · ${INCOMING.includes(c.kind) ? ENTRY_KINDS[c.kind as EntryKind] : CHEQUE_KINDS[c.kind as ChequeKind]}`}{c.number && ` · شمارهٔ ${c.number}`} · سررسید {jalaliText(c.due)}</span></span>
        <span className="end">
          <b className="block nowrap">{amount(c.amount)}</b>
          <span className={`badge ${late ? 'negative' : ''}`}>{late ? 'سررسید گذشته' : STATES[c.status]}</span>
        </span>
      </div>
      {c.spentTo && <span className="muted">به {c.spentTo} داده شد ({CHEQUE_KINDS[c.spentKind!]})</span>}
      <div className="actions">
        <ChannelField channels={channels} label={`دستهٔ درگاه چک ${c.party}`} value={c.channel} onChange={file} />
        {c.status === 'pending' ? (
          <>
            <button type="button" onClick={() => void stamped({ status: 'cleared' }, 'پاس شد')}>پاس شد</button>
            <button type="button" onClick={() => { if (confirm(`چک ${c.party} برگشت خورده است؟`)) void stamped({ status: 'bounced' }, 'برگشت خورد', true); }}>برگشت خورد</button>
            {c.direction === 'in' && <button type="button" aria-expanded={spending} onClick={() => setSpending(!spending)}>خرج کردم</button>}
          </>
        ) : (
          <>
            {c.status === 'spent' && <button type="button" onClick={() => { if (confirm(`چک ${c.party} برگشت خورده است؟`)) void stamped({ status: 'bounced' }, 'برگشت خورد', true); }}>برگشت خورد</button>}
            <button type="button" className="ghost" onClick={() => void settle({ status: 'pending' })}>برگرداندن به «در جریان»</button>
          </>
        )}
        <button type="button" className="ghost danger" onClick={remove}>حذف</button>
      </div>
      {spending && c.status === 'pending' && <Spend done={(body) => stamped({ status: 'spent', ...body }, 'خرج شد')} />}
    </li>
  );
}

function Start({ path, since, done }: { path: string; since: string; done: () => Promise<void> }) {
  const [date, setDate] = useState(since);
  return (
    <Form submit="ذخیرهٔ تاریخ شروع" saved="تاریخ شروع ذخیره شد" onSubmit={async () => { await api(`${path}/start`, 'PUT', { since: date }); await done(); }}>
      <p className="muted">موجودی از این روز و از صفر حساب می‌شود: فقط واریزها و پرداخت‌هایی که تاریخشان از این روز به بعد است.</p>
      <div className="toolbar"><DatePicker label="تاریخ شروع" value={date} onChange={setDate} /></div>
    </Form>
  );
}

export function CashPage({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/cash`;
  const [period, setPeriod] = useState<'month' | 'last' | 'all'>('month');
  const [channel, setChannel] = useState('*');
  const load = useCallback(() => api<Cash>(`${path}?period=${period}${channelQuery(channel)}`), [path, period, channel]);
  const { data, error, reload } = useLive(load);
  const [failed, setFailed] = useState('');
  const [tab, setTab] = useState<'summary' | 'cheques' | 'payments'>('summary');
  const [finished, setFinished] = useState(false);
  const removed = useRemoved();
  useEffect(() => {
    const again = () => void reload();
    window.addEventListener(ENTERED, again);
    return () => window.removeEventListener(ENTERED, again);
  }, [reload]);
  /** Says whether it was saved, for those who celebrate it. */
  const act = async (run: () => Promise<unknown>, stamped?: boolean) => {
    try {
      await run();
      setFailed('');
      // A stamp on the spot says it better than a message.
      if (!stamped) toast('ثبت شد');
      await reload();
      return true;
    } catch (err) {
      setFailed((err as Error).message);
      return false;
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
        {d.channels.length > 0 && <ChannelPick channels={d.channels} value={channel} onChange={setChannel} />}
        {channel !== '*' && <p className="muted">فقط پول همین دسته. ممکن است منفی شود، چون خرج آن از پول دستهٔ دیگری داده شده باشد.</p>}
        <BankCard balance={amount(d.cash)} money={money} negative={d.cash < 0} since={d.since}
          holder={channel === '*' ? workspace.name : d.channels.find((c) => c.id === channel)?.name ?? 'بدون دسته'}
          hue={channel === '*' ? 244 : HUES[d.channels.findIndex((c) => c.id === channel)] ?? 215} />
        <dl className="pocket">
          <div><dt>در راه از درگاه‌ها</dt><dd>{amount(d.pending)}</dd></div>
          {d.waiting.in > 0 && <div><dt>چک دریافتی</dt><dd>{amount(d.waiting.in)}</dd></div>}
          {d.waiting.out > 0 && <div><dt>چک پرداختی</dt><dd>{amount(d.waiting.out)}</dd></div>}
        </dl>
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
      const listed = d.cheques.filter((c) => (c.status !== 'pending') === finished && !removed.has(c.id));
      if (finished) listed.reverse();
      return (
        <>
          <Sheet label="ثبت چک" title="چک تازه">
            {(close) => <AddCheque key={channel} path={path} money={money} channels={d.channels} picked={channel} done={async () => { close(); await reload(); }} />}
          </Sheet>
          <Glide className="tabs">
            <button type="button" aria-pressed={!finished} onClick={() => setFinished(false)}>در جریان</button>
            <button type="button" aria-pressed={finished} onClick={() => setFinished(true)}>تعیین‌تکلیف‌شده</button>
          </Glide>
          <div className="card">
            {listed.length === 0 ? <p className="muted">چکی اینجا نیست.</p> : (
              <ul className="ledger">
                {listed.map((c) => (
                  <ChequeRow key={c.id} cheque={c} today={d.today} channels={d.channels} amount={amount}
                    file={(channel) => void act(() => api(`${path}/cheques/${c.id}/channel`, 'PATCH', { channel }))}
                    settle={(body) => act(() => api(`${path}/cheques/${c.id}`, 'PATCH', body), (body as { status: string }).status !== 'pending')}
                    remove={() => removeLater(c.id, `چک ${c.party} و اثرش از حساب حذف می‌شود`, () => api(`${path}/cheques/${c.id}`, 'DELETE'), reload)} />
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
            {d.spent.added > 0 && <div className="kpi"><span className="muted">وام و سرمایه</span><b>{figure(d.spent.added)}</b></div>}
            {d.spent.other > 0 && <div className="kpi"><span className="muted">برداشت، اقساط و سایر</span><b>{figure(d.spent.other)}</b></div>}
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
        <p><Link to="/accounting">گزارش‌های کامل حسابداری</Link></p>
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
        <Sheet label="ثبت هزینه یا خرید" title="ثبت تازه">
          {(close) => <AddEntry key={channel} path={path} money={money} channels={d.channels} picked={channel} done={async () => { close(); await reload(); }} />}
        </Sheet>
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
              {d.entries.filter((e) => !removed.has(e.id)).map((e) => (
                <EntryRow key={e.id} entry={e} money={money} channels={d.channels} amount={amount}
                  send={(to, method, body, stamped) => act(() => api(`${path}/entries/${to}`, method, body), stamped)}
                  end={() => { if (confirm(`پرداخت ماهانهٔ «${e.title}» از فردا متوقف شود؟`)) void act(() => api(`${path}/entries/${e.id}`, 'PATCH', { until: today() })); }}
                  remove={() => removeLater(e.id, `«${e.title}» و پرداخت‌های گذشته‌اش حذف می‌شود`, () => api(`${path}/entries/${e.id}`, 'DELETE'), reload)} />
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
      <Status error={error || failed} loading={!data} shape="bank" />
      {data && (data.since === null
        ? <div className="card"><h2>از چه تاریخی حساب کنیم؟</h2><Start path={path} since={today()} done={reload} /></div>
        : body(data))}
    </>
  );
}
