import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { CATEGORIES, FLOWS, FLOWS_IN, type Category, type Flow } from '../../../api/src/cash/categories';
import { comparisonLines, statementLines } from '../../../api/src/cash/lines';
import { api, currencyName, type Books, type BooksReport, type Due, type Workspace } from '../api';
import { ChannelPick, channelQuery } from '../channels';
import { jalaliText } from '../DatePicker';
import { canExport, download, PrintButton } from '../Export';
import { amountIn, useLive } from '../Filters';
import { Help, Select, Status } from '../ui';
import { Balance, Parties, Reconcile, StockValue, Vat } from './Books';

const SPANS = [[3, '۳ ماه اخیر'], [6, '۶ ماه اخیر'], [12, '۱۲ ماه اخیر']] as const;
const TABS = [
  ['compare', 'کلی و به تفکیک دسته'], ['pnl', 'سود و زیان'], ['balance', 'ترازنامه'], ['flow', 'گردش وجوه نقد'], ['dues', 'طلب و بدهی به تفکیک سررسید'],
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

/** One bar a group, as long as its figure is large; a loss is red. */
function Shares({ title, rows, amount, money, open }: {
  title: string; rows: { id: string; name: string; value: number }[]; amount: (v: number) => string; money: string; open: (id: string) => void;
}) {
  const largest = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="card">
      <h3>{title} <small className="muted">{money}</small></h3>
      {rows.map((r) => (
        <button type="button" className="share" key={r.id} onClick={() => open(r.id)}>
          <span className="row"><span>{r.name}</span><Sum value={r.value} amount={amount} /></span>
          <i className={r.value < 0 ? 'loss' : ''} style={{ width: `${Math.abs(r.value) / largest * 100}%` }} />
        </button>
      ))}
    </div>
  );
}

/** The comparison's lines under the heading each one follows. */
function sections<T extends { section: string }>(lines: T[]) {
  const found: [string, T[]][] = [];
  for (const line of lines) {
    if (line.section) found.push([line.section, []]);
    found.at(-1)![1].push(line);
  }
  return found;
}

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
  const [chosen, setTab] = useState<Tab>();
  const [channel, setChannel] = useState('*');
  const load = useCallback(() => api<Books>(`${path}?months=${span}${channelQuery(channel)}`), [path, span, channel]);
  const { data, error, reload } = useLive(load);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  // What is opened below a statement: one category of one month.
  const [opened, setOpened] = useState<{ month: number; category: Category }>();
  const [only, setOnly] = useState<{ month: string; flow: string }>({ month: '', flow: '' });
  const [limit, setLimit] = useState(PAGE);

  const grouped = !!data && data.since !== null && data.channels.length > 0;
  // The comparison is where to start when the owner has grouped the gateways.
  const tab: Tab = chosen ?? (grouped ? 'compare' : 'pnl');
  const tabs = TABS.filter(([key]) => grouped || key !== 'compare');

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
    if (tab === 'compare') {
      const columns = d.comparison;
      const groups = columns.filter((c) => c.id !== '*');
      return (
        <>
          <Shares title="درآمد خالص دوره" money={money} amount={amount}
            rows={groups.map((c) => ({ ...c, value: c.statement.sales + c.statement.chequeSales + c.statement.charged - c.statement.returned }))}
            open={(id) => { setChannel(id); setTab('pnl'); }} />
          <Shares title="سود خالص دوره" money={money} amount={amount}
            rows={groups.map((c) => ({ ...c, value: c.statement.net }))} open={(id) => { setChannel(id); setTab('pnl'); }} />
          {/* One table a section, so the names of the columns are never far away. */}
          {sections(comparisonLines(columns)).map(([title, lines]) => (
            <div className="card scroll" key={title}>
              <h3>{title} <small className="muted">{money}</small></h3>
              <table className="book compare">
                <thead><tr><th>شرح</th>{columns.map((c) => (
                  <th key={c.id}><button type="button" className="cell" onClick={() => { setChannel(c.id); setOpened(undefined); setTab('pnl'); }}>{c.name}</button></th>
                ))}</tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.label} className={l.strong ? 'strong' : ''}>
                      <td>{l.label}</td>{l.values.map((v, i) => <td key={i}><Sum value={v} amount={amount} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <p className="muted">فروش، کارمزد و پولی که از درگاه می‌آید از روی درگاه هر سفارش تفکیک می‌شود. هزینه، خرید و چک به دسته‌ای می‌روند که در «موجودی نقدی» برایشان انتخاب کرده‌اید؛ بقیه «بدون دسته» است. موجودی انبار و مانده‌های اول دوره مشترک‌اند. جمع دسته‌ها و «بدون دسته» با کل برابر است. برای ریز گزارش‌های هر دسته، نام آن را بزنید.</p>
        </>
      );
    }
    const cashPath = `workspaces/${workspace.id}/cash`;
    if (tab === 'balance') return <Balance key={channel} d={d} amount={amount} money={money} path={cashPath} done={reload} part={channel !== '*' && channel !== ''} />;
    if (tab === 'parties') return <Parties d={d} amount={amount} money={money} />;
    if (tab === 'vat') return <Vat d={d} amount={amount} money={money} />;
    if (tab === 'stock') return (
      <>
        {grouped && channel !== '*' && <p className="notice">انبار مشترک است و به دسته تقسیم نمی‌شود؛ این کل موجودی است.</p>}
        <StockValue d={d} amount={amount} money={money} />
      </>
    );
    if (tab === 'recon') return <Reconcile key={channel} d={d} amount={amount} money={money} path={cashPath} done={reload} />;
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
      <p className="print-only">{tabs.find(([k]) => k === tab)?.[1]}{channel !== '*' && data && data.since !== null && ` · ${data.channels.find((c) => c.id === channel)?.name ?? 'بدون دسته'}`}</p>
      <Status error={error || failed} loading={!data} shape="table" />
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
                    await download(`/api/${path}/export?months=${span}${channelQuery(channel)}`);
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
          <div className="picks filters">
            <Select label="گزارش" prefix="گزارش: " className="report-pick" value={tab} options={tabs} onChange={(key) => { setTab(key); setOpened(undefined); }} />
            {grouped && tab !== 'compare' && <ChannelPick channels={data.channels} value={channel} onChange={(v) => { setChannel(v); setOpened(undefined); }} />}
          </div>
          {body(data)}
        </>
      )}
    </>
  );
}
