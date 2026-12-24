import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { CATEGORIES, FLOWS, FLOWS_IN, type Category, type Flow } from '../../../api/src/cash/categories';
import { statementLines } from '../../../api/src/cash/lines';
import { api, currencyName, type Books, type BooksReport, type Due, type Workspace } from '../api';
import { jalaliText } from '../DatePicker';
import { canExport, download, PrintButton } from '../Export';
import { amountIn, useLive } from '../Filters';
import { Help, Select, Status } from '../ui';
import { Balance, Parties, Reconcile, StockValue, Vat } from './Books';

const SPANS = [[3, '۳ ماه اخیر'], [6, '۶ ماه اخیر'], [12, '۱۲ ماه اخیر']] as const;
const TABS = [
  ['pnl', 'سود و زیان'], ['balance', 'ترازنامه'], ['flow', 'گردش وجوه نقد'], ['dues', 'طلب و بدهی به تفکیک سررسید'],
  ['parties', 'طرف‌حساب‌ها'], ['vat', 'مالیات بر ارزش افزوده'], ['spend', 'هزینه‌ها'], ['stock', 'ارزش موجودی انبار'],
  ['recon', 'تطبیق واریز درگاه‌ها'], ['ledger', 'دفتر تراکنش‌ها'],
] as const;
type Tab = (typeof TABS)[number][0];
const PAGE = 100;

const monthName = (iso: string) => jalaliText(iso).split(' ').slice(1).join(' ');
/** A loss or money going out is written with its sign, on the left of the figure. */
const Sum = ({ value, amount }: { value: number; amount: (v: number) => string }) => (
  value === 0 ? <span className="muted">—</span>
    : <bdi dir="ltr" className={value < 0 ? 'minus' : ''}>{value < 0 ? '−' : ''}{amount(Math.abs(value))}</bdi>
);

const AGES: [string, (days: number) => boolean][] = [
  ['سررسید گذشته', (d) => d < 0], ['تا ۳۰ روز', (d) => d >= 0 && d <= 30], ['۳۱ تا ۶۰ روز', (d) => d > 30 && d <= 60],
  ['۶۱ تا ۹۰ روز', (d) => d > 60 && d <= 90], ['بیش از ۹۰ روز', (d) => d > 90],
];

function Dues({ title, list, amount, money }: { title: string; list: Due[]; amount: (v: number) => string; money: string }) {
  const total = (rows: Due[]) => rows.reduce((n, d) => n + d.amount, 0);
  return (
    <>
      <h2>{title}: {amount(total(list))} <small className="muted">{money}</small></h2>
      <div className="card">
        {list.length === 0 && <p className="muted">موردی نیست.</p>}
        {AGES.map(([label, within]) => {
          const rows = list.filter((d) => within(d.days));
          return rows.length > 0 && (
            <details key={label} open={label === 'سررسید گذشته'} className="age">
              <summary className="row"><span className={label === 'سررسید گذشته' ? 'negative' : ''}>{label}</span><b>{amount(total(rows))}</b></summary>
              <ul className="ledger">
                {rows.map((d, i) => (
                  <li key={i}><span>{d.title}<span className="muted block">{jalaliText(d.date)}</span></span><span className="nowrap">{amount(d.amount)}</span></li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>
    </>
  );
}

export function AccountingPage({ workspace }: { workspace: Workspace }) {
  const path = `workspaces/${workspace.id}/cash/books`;
  const [span, setSpan] = useState<number>(3);
  const [tab, setTab] = useState<Tab>('pnl');
  const load = useCallback(() => api<Books>(`${path}?months=${span}`), [path, span]);
  const { data, error, reload } = useLive(load);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  // What is opened below a statement: one category of one month.
  const [opened, setOpened] = useState<{ month: number; category: Category }>();
  const [only, setOnly] = useState<{ month: string; flow: string }>({ month: '', flow: '' });
  const [limit, setLimit] = useState(PAGE);

  const body = (d: BooksReport) => {
    const amount = amountIn(['IRT', 'IRR'].includes(d.currency) ? 'IR' : d.currency);
    const money = currencyName(d.currency);
    const statements = d.months.map((m) => m.statement);
    const lines = statementLines(statements);
    const head = (first: string, total?: boolean) => (
      <thead><tr><th>{first}</th>{d.months.map((m, i) => <th key={m.from}>{monthName(m.from)}{i === 0 && ' (تا امروز)'}</th>)}{total && <th>جمع</th>}</tr></thead>
    );
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    const cell = (month: number, category: Category, value: number) => (value
      ? <button type="button" className="cell" onClick={() => setOpened({ month, category })}><Sum value={value} amount={amount} /></button>
      : <Sum value={0} amount={amount} />);
    const detail = opened && statements[opened.month] && (
      <div className="card">
        <div className="row"><h3>{CATEGORIES[opened.category]} · {monthName(d.months[opened.month]!.from)}</h3><button type="button" className="ghost no-print" onClick={() => setOpened(undefined)}>بستن</button></div>
        <ul className="ledger">
          {statements[opened.month]!.items.filter((i) => i.category === opened.category).map((i, n) => (
            <li key={n}><span>{i.title}<span className="muted block">{jalaliText(i.date)}</span></span><span className="nowrap">{amount(i.amount)}</span></li>
          ))}
        </ul>
      </div>
    );
    const showFlow = (month: string, flow: Flow) => { setOnly({ month, flow }); setLimit(PAGE); setTab('ledger'); };

    if (tab === 'pnl' || tab === 'spend') {
      const shown = tab === 'pnl' ? lines : lines.filter((l) => l.category !== undefined);
      const sign = tab === 'pnl' ? 1 : -1;
      const unknown = sum(statements.map((s) => s.unknownSales + s.chequeUnknown));
      return (
        <>
          {tab === 'spend' && shown.length === 0 ? <div className="card"><p className="muted">هزینه‌ای در این بازه ثبت نشده است. هزینه‌ها را در <Link to="/cash">موجودی نقدی</Link> ثبت کنید.</p></div> : (
            <div className="card scroll">
              <table className="book">
                {head(money, true)}
                <tbody>
                  {shown.map((l) => (
                    <tr key={l.label} className={l.strong ? 'strong' : ''}>
                      <td>{l.label}</td>
                      {statements.map((s, i) => <td key={i}>{l.category !== undefined ? cell(i, l.category, sign * l.of(s)) : <Sum value={sign * l.of(s)} amount={amount} />}</td>)}
                      <td><Sum value={sign * sum(statements.map(l.of))} amount={amount} /></td>
                    </tr>
                  ))}
                  {tab === 'spend' && (
                    <tr className="strong">
                      <td>جمع هزینه‌ها</td>
                      {statements.map((s, i) => <td key={i}><Sum value={s.expenses} amount={amount} /></td>)}
                      <td><Sum value={sum(statements.map((s) => s.expenses))} amount={amount} /></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {tab === 'pnl' && unknown > 0 && <p className="notice">{amount(unknown)} {money} فروش قیمت خرید ندارد و در این گزارش نیامده است.</p>}
          {detail}
        </>
      );
    }
    if (tab === 'flow') {
      const used = (Object.keys(FLOWS) as Flow[]).filter((f) => d.months.some((m) => m.flow.by[f]));
      return (
        <div className="card scroll">
          <table className="book">
            {head(money)}
            <tbody>
              <tr className="strong"><td>موجودی اول دوره</td>{d.months.map((m) => <td key={m.from}><Sum value={m.flow.opening} amount={amount} /></td>)}</tr>
              {used.map((f) => (
                <tr key={f}>
                  <td>{FLOWS[f]}</td>
                  {d.months.map((m) => (
                    <td key={m.from}>{m.flow.by[f]
                      ? <button type="button" className="cell" onClick={() => showFlow(m.from, f)}><Sum value={FLOWS_IN.includes(f) ? m.flow.by[f] : -m.flow.by[f]} amount={amount} /></button>
                      : <Sum value={0} amount={amount} />}</td>
                  ))}
                </tr>
              ))}
              <tr className="strong"><td>موجودی پایان دوره</td>{d.months.map((m) => <td key={m.from}><Sum value={m.flow.closing} amount={amount} /></td>)}</tr>
            </tbody>
          </table>
        </div>
      );
    }
    const cashPath = `workspaces/${workspace.id}/cash`;
    if (tab === 'balance') return <Balance d={d} amount={amount} money={money} path={cashPath} done={reload} />;
    if (tab === 'parties') return <Parties d={d} amount={amount} money={money} />;
    if (tab === 'vat') return <Vat d={d} amount={amount} money={money} />;
    if (tab === 'stock') return <StockValue d={d} amount={amount} money={money} />;
    if (tab === 'recon') return <Reconcile d={d} amount={amount} money={money} path={cashPath} done={reload} />;
    if (tab === 'dues') {
      return (
        <>
          <Dues title="دریافتنی‌ها" list={d.dues.receivable} amount={amount} money={money} />
          <Dues title="پرداختنی‌ها" list={d.dues.payable} amount={amount} money={money} />
        </>
      );
    }
    const month = d.months.find((m) => m.from === only.month);
    const listed = d.ledger.filter((l) => (!month || (l.date >= month.from && l.date <= month.to)) && (!only.flow || l.flow === only.flow)).reverse();
    return (
      <>
        <div className="toolbar">
          <Select label="ماه" value={only.month} options={[['', 'همهٔ ماه‌ها'] as const, ...d.months.map((m) => [m.from, monthName(m.from)] as const)]}
            onChange={(v) => { setOnly({ ...only, month: v }); setLimit(PAGE); }} />
          <Select label="نوع" value={only.flow} options={[['', 'همهٔ تراکنش‌ها'] as const, ...Object.entries(FLOWS)]}
            onChange={(v) => { setOnly({ ...only, flow: v }); setLimit(PAGE); }} />
        </div>
        <div className="card">
          {listed.length === 0 ? <p className="muted">تراکنشی نیست.</p> : (
            <ul className="ledger">
              {listed.slice(0, limit).map((l, i) => (
                <li key={i}>
                  <span>{l.title}<span className="muted block">{jalaliText(l.date)} · {FLOWS[l.flow]}{l.category !== null && ` · ${CATEGORIES[l.category]}`}</span></span>
                  <span className="end nowrap"><span className="block"><Sum value={l.amount} amount={amount} /></span><span className="muted">مانده <bdi dir="ltr">{amount(l.balance)}</bdi></span></span>
                </li>
              ))}
            </ul>
          )}
          {listed.length > limit && <button type="button" className="link no-print" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
        </div>
      </>
    );
  };

  return (
    <>
      <div className="row head">
        <h1>حسابداری</h1>
        <Help>
          <p>گزارش مدیریتی است، نه دفتر قانونی. از تاریخ شروعِ «موجودی نقدی» حساب می‌شود و ماه‌ها شمسی‌اند.</p>
          <p><b>سود و زیان:</b> هر درآمد و هزینه در ماهِ خودش، حتی اگر پولش هنوز جابه‌جا نشده باشد. خرید کالا وقتی فروخته شود به‌شکل «بهای کالا» می‌آید. وام، سرمایه و برداشت شخصی در آن نیست.</p>
          <p><b>گردش نقد:</b> فقط پولی که واقعاً جابه‌جا شده است.</p>
          <p>سود و زیان بدون مالیات بر ارزش افزوده است و گردش نقد با آن.</p>
        </Help>
      </div>
      <p className="print-only">{TABS.find(([k]) => k === tab)![1]}</p>
      <Status error={error || failed} loading={!data} />
      {data && data.since === null && <div className="card"><p>اول در <Link to="/cash">موجودی نقدی</Link> تاریخ شروع را تعیین کنید.</p></div>}
      {data && data.since !== null && (
        <>
          <div className="toolbar">
            <Select label="بازه" icon="calendar" value={span} options={SPANS} onChange={(v) => { setSpan(v); setOpened(undefined); }} />
            <span className="actions">
              {canExport(workspace) && (
                <button type="button" disabled={busy} onClick={async () => {
                  setBusy(true);
                  setFailed('');
                  try {
                    await download(`/api/${path}/export?months=${span}`);
                  } catch (e) {
                    setFailed((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}>{busy ? 'در حال ساخت…' : 'اکسل برای حسابدار'}</button>
              )}
              {' '}<PrintButton label="چاپ" />
            </span>
          </div>
          <Select label="گزارش" prefix="گزارش: " className="report-pick" value={tab} options={TABS} onChange={(key) => { setTab(key); setOpened(undefined); }} />
          {body(data)}
        </>
      )}
    </>
  );
}
