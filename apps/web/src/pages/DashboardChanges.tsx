import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  api, currencyName, type ChangeMetric, type DashboardChanges as Changes,
} from '../api';
import { channelQuery } from '../channels';
import { searchRefPath } from '../DeepLink';
import { amountIn, Change, number, range, useLive } from '../Filters';
import { ResponsiveTable, type ResponsiveColumn } from '../ResponsiveTable';
import { Status } from '../ui';

const LABELS: Record<ChangeMetric, string> = {
  netSales: 'فروش خالص کالا', total: 'کل مبلغ دریافتی', orders: 'تعداد سفارش', averageOrder: 'میانگین سبد',
  items: 'تعداد اقلام', discount: 'تخفیف', refunds: 'مرجوعی', tax: 'مالیات', shipping: 'هزینهٔ ارسال',
};
const COUNTS = new Set<ChangeMetric>(['orders', 'items']);

/** Why the selected dashboard indicator moved, with the deepest permitted drill-down. */
export function DashboardChanges({ path, query, channel, metric }: {
  path: string; query: string; channel: string; metric: ChangeMetric;
}) {
  const [params, setParams] = useSearchParams();
  const open = params.get('changes') === '1';
  const toggle = () => {
    const next = new URLSearchParams(params);
    if (open) next.delete('changes'); else next.set('changes', '1');
    setParams(next);
  };
  const load = useCallback(() => open
    ? api<Changes>(`${path}/changes?${query}${channelQuery(channel)}&metric=${encodeURIComponent(metric)}`)
    : Promise.resolve(undefined), [open, path, query, channel, metric]);
  const { data, error } = useLive(load);
  const shownMetric = data?.metric ?? metric;
  const count = COUNTS.has(shownMetric);
  const amount = data ? amountIn(data.currency) : (v: number) => String(v);
  const money = data ? currencyName(data.shownCurrency) : '';
  const format = (value: number) => count ? number(value) : `${amount(value)} ${money}`;
  const columns: ResponsiveColumn<Changes['drivers'][number]>[] = [
    {
      key: 'name', header: 'عامل تغییر',
      cell: (driver) => <span>{driver.name}{driver.storeName && <small className="muted"> · {driver.storeName}</small>}</span>,
    },
    { key: 'current', header: 'این دوره', cell: (driver) => format(driver.current) },
    { key: 'previous', header: 'دورهٔ قبل', cell: (driver) => format(driver.previous) },
    {
      key: 'change', header: 'تغییر',
      cell: (driver) => <span className="nowrap">{driver.delta > 0 ? '+' : ''}{format(driver.delta)} <Change now={driver.current} before={driver.previous} /></span>,
    },
  ];
  const details = (driver: Changes['drivers'][number]) => driver.orders?.length ? (
    <div className="drill-orders">
      <span className="muted">سفارش‌ها و مرجوعی‌های این عامل:</span>
      <ul>
        {driver.orders.map((order) => (
          <li key={`${order.kind}:${order.entry}`}>
            <Link to={searchRefPath(order.ref)}>سفارش {order.number || order.id}</Link>
            <span className="muted">
              {' · '}{order.kind === 'refund' ? 'مرجوعی' : 'خرید'} · {order.period === 'current' ? 'این دوره' : 'دورهٔ قبل'}
              {' · '}{new Date(order.at).toLocaleDateString('fa-IR')}
              {order.money && ` · ${amount(order.money.amount)} ${currencyName(order.money.currency)}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  return (
    <section className="card change-explanation" aria-label="علت تغییر شاخص">
      <div className="row">
        <h2>چرا {LABELS[shownMetric]} تغییر کرد؟</h2>
        <button type="button" className="link no-print" aria-expanded={open} onClick={toggle}>
          {open ? 'بستن توضیح' : 'دیدن عامل‌های تغییر'}
        </button>
      </div>
      {open && (
        <>
          <Status error={error} loading={!data} />
          {data && (
            <>
              <p className="muted period">{range(data.period)} در برابر {range(data.comparedPeriod)}</p>
              <p className="muted">
                بزرگ‌ترین عامل‌های تغییر در این مقایسه؛ هر ردیف مقدار همان عامل را در دو دوره نشان می‌دهد.
                {shownMetric === 'averageOrder' ? ' میانگین سبد جمع‌پذیر نیست؛ هر ردیف میانگین همان عامل است.' : shownMetric === 'netSales' ? ' مرجوعی بدون اقلام در ردیف جدا حساب می‌شود.' : ''}
              </p>
              <ResponsiveTable
                rows={data.drivers}
                columns={columns}
                getKey={(driver) => driver.key}
                rowLink={(driver) => driver.ref ? searchRefPath(driver.ref) : undefined}
                details={details}
                empty="تغییری در این مقایسه ثبت نشده است."
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
