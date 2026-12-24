import { useCallback, useState, type CSSProperties } from 'react';
import { api, currencyName, type Heatmap, type Occasion, type Occasions, type Workspace } from '../api';
import { ask } from '../ask';
import { DatePicker, jalaliText } from '../DatePicker';
import { ExportBar } from '../Export';
import { amountIn, Change, CurrencySelect, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Glide, Field, Form, Status, useNarrow, Help } from '../ui';

const DAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const sum = (cells: { orders: number; sales: number }[], key: 'orders' | 'sales') => cells.reduce((s, c) => s + c[key], 0);
const top = (values: number[]) => values.indexOf(Math.max(...values));

function HeatmapView({ path, workspace }: { path: string; workspace: Workspace }) {
  const hide = workspace.hideAmounts;
  const period = usePeriod();
  const [key, setKey] = useState<'orders' | 'sales'>('orders');
  const [picked, setPicked] = useState<[number, number]>();
  const narrow = useNarrow();
  const { ready, query } = period;
  const load = useCallback(async () => (ready ? api<Heatmap>(`${path}/heatmap?${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';
  const text = (v: number) => (key === 'orders' ? `${number(v)} سفارش` : `${amount(v)} ${money}`);
  const max = Math.max(0, ...(data?.cells.flat().map((c) => c[key]) ?? []));
  const describe = (day: number, hour: number) =>
    `${DAYS[day]}، ساعت ${number(hour)} تا ${number(hour + 1)}: ${number(data!.cells[day]![hour]!.orders)} سفارش${hide ? '' : `، ${amount(data!.cells[day]![hour]!.sales)} ${money}`}`;

  return (
    <>
      <PeriodControls period={period} data={data} noCompare actions={ready && data && <ExportBar workspace={workspace} path={path} query={query} />} />
      <Status error={error} loading={ready && !data} shape="table" />
      {ready && data && (
        <div className="card">
          <div className="row">
            <h2>روز و ساعت پرفروش</h2>
            {!hide && (
              <Glide className="pills no-print" role="group" aria-label="معیار">
                <button type="button" aria-pressed={key === 'orders'} onClick={() => setKey('orders')}>تعداد سفارش</button>
                <button type="button" aria-pressed={key === 'sales'} onClick={() => setKey('sales')}>مبلغ فروش</button>
              </Glide>
            )}
          </div>
          <p className="muted">{range(data.period)}</p>
          {max > 0 && (
            <dl className="peaks">
              <div><dt>پرفروش‌ترین روز</dt><dd>{DAYS[top(data.cells.map((row) => sum(row, key)))]}</dd></div>
              <div><dt>پرفروش‌ترین ساعت</dt><dd>{number(top(HOURS.map((h) => sum(data.cells.map((row) => row[h]!), key))))} تا {number(top(HOURS.map((h) => sum(data.cells.map((row) => row[h]!), key))) + 1)}</dd></div>
            </dl>
          )}
          {/* On a phone the hours run downwards, so that the whole week fits the screen. */}
          <div className="scroll">
            <table className={narrow ? 'heatmap tall' : 'heatmap'}>
              <thead>
                <tr><th />{narrow
                  ? DAYS.map((d) => <th key={d} scope="col" title={d}>{d === 'پنجشنبه' ? 'پنج' : d.replace('شنبه', '').replace('\u200c', '') || 'شنبه'}</th>)
                  : HOURS.map((h) => <th key={h} scope="col">{number(h)}</th>)}</tr>
              </thead>
              <tbody>
                {(narrow ? HOURS : DAYS.map((_, i) => i)).map((line) => (
                  <tr key={line}>
                    <th scope="row">{narrow ? number(line) : DAYS[line]}</th>
                    {(narrow ? DAYS.map((_, i) => i) : HOURS).map((column) => {
                      const [day, hour] = narrow ? [column, line] : [line, column];
                      const cell = data.cells[day]![hour]!;
                      return (
                        <td key={column}>
                          <button type="button" title={describe(day, hour)} aria-label={describe(day, hour)}
                            aria-pressed={picked?.[0] === day && picked[1] === hour}
                            style={{ '--heat': `${max && cell[key] > 0 ? Math.round(12 + (cell[key] / max) * 88) : 0}%` } as CSSProperties}
                            onClick={() => setPicked([day, hour])} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={picked ? 'picked' : 'muted'} role="status">{picked ? describe(...picked) : max > 0 ? `پررنگ‌ترین خانه: ${text(max)}. برای دیدن عدد، روی خانه بزنید.` : 'در این بازه سفارشی نیست.'}</p>
        </div>
      )}
    </>
  );
}

/** The owner's own dates: a correction of a computed one, or a new campaign. */
function DatesForm({ submit, name, from: start, to: end, onSave }: {
  submit: string; name?: boolean; from?: string; to?: string; onSave: (v: { name: string; from: string; to: string }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(start ?? '');
  const [to, setTo] = useState(end ?? '');
  return (
    <Form submit={submit} onSubmit={async () => {
      if (!from || !to) throw new Error('تاریخ شروع و پایان را انتخاب کنید');
      await onSave({ name: title, from, to });
    }}>
      {name && <Field label="نام مناسبت یا کمپین" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={60} />}
      <div className="controls">
        <DatePicker label="از" value={from} onChange={setFrom} future />
        <DatePicker label="تا" value={to} onChange={setTo} future />
      </div>
    </Form>
  );
}

function OccasionsView({ path, workspace }: { path: string; workspace: Workspace }) {
  const [currency, setCurrency] = useState('');
  const [editing, setEditing] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api<Occasions>(`${path}/occasions${currency ? `?currency=${currency}` : ''}`), [path, currency]);
  const { data, error: loadError, reload } = useLive(load);
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';
  const owner = workspace.role === 'owner';
  const base = `workspaces/${workspace.id}/occasions`;

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      setEditing('');
      setError('');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  // Daily averages, so occurrences of different lengths compare fairly. Without amounts, orders are compared.
  const hide = workspace.hideAmounts;
  const daily = (f: { orders: number; days: number; daily: number }) => (hide ? f.orders / f.days : f.daily);
  const against = (o: Occasion, other: Occasion['before']) => (other ? (
    <>
      <Change now={daily(o.current!)} before={daily(other)} />
      <span className="muted before">{hide ? `${number(other.orders)} سفارش` : amount(other.netSales)}</span>
    </>
  ) : <span className="muted">—</span>);

  return (
    <>
      <div className="toolbar">
        <CurrencySelect data={data} onChange={setCurrency} />
        {owner && data && (
          <button type="button" className={adding ? '' : 'primary'} aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? 'بستن' : '+ مناسبت یا کمپین'}
          </button>
        )}
        <div className="actions">{data && <ExportBar workspace={workspace} path={path} query={currency ? `currency=${currency}` : ''} />}</div>
      </div>
      <Status error={loadError || error} loading={!data} />
      {owner && data && adding && (
        <div className="card no-print">
          <h2>افزودن مناسبت یا کمپین</h2>
          <p className="muted">برای همهٔ کاربران این فضای کاری دیده می‌شود.</p>
          <DatesForm submit="افزودن" name onSave={async (value) => {
            await api(base, 'POST', value);
            setAdding(false);
            await reload();
          }} />
        </div>
      )}
      {data && (
        <>
          <h2 className="print-only">فروش مناسبت‌ها</h2>
          <div className="lead"><p className="muted">آخرین نوبت هر مناسبت</p><Help><p>آخرین نوبت هر مناسبت. تغییرها بر پایهٔ میانگین روزانهٔ {hide ? 'تعداد سفارش' : 'فروش خالص'} است؛ مناسبتِ در جریان فقط تا همین لحظه مقایسه می‌شود.</p></Help></div>
          <div className="occasions">
          {data.occasions.map((o) => {
            const id = o.id ?? o.key;
            return (
              <section className="card occasion" key={id}>
                <div className="row">
                  <h2>{o.name}</h2>
                  {o.running && <span className="badge on">در جریان: روز {number(o.elapsed)} از {number(o.days)}</span>}
                </div>
                <span className="muted">{range(o)}</span>
                {o.current ? (
                  <>
                    <p className="figure">
                      {hide
                        ? <><b>{number(o.current.orders)}</b> سفارش</>
                        : <><b>{amount(o.current.netSales)}</b> {money} <span className="muted">· {number(o.current.orders)} سفارش</span></>}
                    </p>
                    <dl>
                      <div><dt>نسبت به پارسال{o.lastYear && ` (${jalaliText(o.lastYear.from)})`}</dt><dd>{against(o, o.lastYear)}</dd></div>
                      <div><dt>نسبت به روزهای قبلش</dt><dd>{against(o, o.before)}</dd></div>
                    </dl>
                  </>
                ) : <p className="muted figure">هنوز شروع نشده است.</p>}
                {(o.lunar || (owner && o.id)) && (
                  <div className="row foot">
                    <span className="muted">{o.lunar && (o.corrected ? 'تاریخ اصلاح‌شده' : 'تاریخ قمری محاسبه‌شده')}</span>
                    {owner && o.lunar && (
                      <button type="button" className="link" aria-expanded={editing === id} onClick={() => setEditing(editing === id ? '' : id)}>اصلاح تاریخ</button>
                    )}
                    {owner && o.id && (
                      <button type="button" className="link danger" onClick={() => {
                        void ask({ title: `«${o.name}» حذف شود؟`, yes: 'حذف', danger: true }).then((yes) => (yes === null ? undefined : run(() => api(`${base}/${o.id}`, 'DELETE'))));
                      }}>حذف</button>
                    )}
                  </div>
                )}
                {editing === id && (
                  <>
                    <DatesForm submit="ذخیرهٔ تاریخ" from={o.from} to={o.to} onSave={async ({ from, to }) => {
                      await api(`${base}/builtin/${o.key}`, 'PUT', { year: o.year, from, to });
                      setEditing('');
                      await reload();
                    }} />
                    {o.corrected && (
                      <button type="button" className="link" onClick={() => void run(() => api(`${base}/builtin/${o.key}/${o.year}`, 'DELETE'))}>برگشت به تاریخ محاسبه‌شده</button>
                    )}
                  </>
                )}
              </section>
            );
          })}
          </div>
        </>
      )}
    </>
  );
}

export function TimePage({ workspace }: { workspace: Workspace }) {
  const [tab, setTab] = useState<'heatmap' | 'occasions'>('heatmap');
  return (
    <StorePage workspace={workspace} title="تحلیل زمانی">
      {(path) => (
        <>
          <Glide className="pills" role="group" aria-label="نوع تحلیل">
            <button type="button" aria-pressed={tab === 'heatmap'} onClick={() => setTab('heatmap')}>روز و ساعت</button>
            <button type="button" aria-pressed={tab === 'occasions'} onClick={() => setTab('occasions')}>مناسبت‌ها</button>
          </Glide>
          {tab === 'heatmap' ? <HeatmapView path={path} workspace={workspace} /> : <OccasionsView path={path} workspace={workspace} />}
        </>
      )}
    </StorePage>
  );
}
