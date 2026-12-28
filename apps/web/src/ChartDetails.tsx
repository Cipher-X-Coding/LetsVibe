import { useEffect, useState } from 'react';
import { api, type BucketOrder, type Report, type ReportOrders } from './api';

/** Lazy-loaded only for the pointer's current bucket, not for the whole report. */
export function ChartDetails({ path, index, unit }: {
  path: string; index: number; unit: Report['unit'];
}) {
  const [data, setData] = useState<ReportOrders>();
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    setData(undefined);
    setError('');
    api<ReportOrders>(`${path}&bucket=${index}`)
      .then((found) => { if (!stale) setData(found); })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [path, index, unit]);

  if (error) return <span className="error">{error}</span>;
  if (!data) return <span className="muted">در حال بارگذاری سفارش‌ها…</span>;
  if (!data.catalog) return <span className="muted">برای دیدن نام کالاها دسترسی تفکیک فروش لازم است.</span>;
  if (!data.orders.length) return <span className="muted">سفارشی در این بازه ثبت نشده است.</span>;

  const when = (order: BucketOrder) => {
    // The chart label already names the day for hour/day views. Longer buckets
    // need the exact date beside the time to keep individual orders distinct.
    const longer = unit === 'week' || unit === 'month' || unit === 'year';
    const options: Intl.DateTimeFormatOptions = {
      timeZone: order.timeZone, hour: '2-digit', minute: '2-digit',
      ...(longer ? { day: 'numeric', month: 'short' } : {}),
    };
    return new Date(order.at).toLocaleString('fa-IR', options);
  };

  return (
    <ul className="bucket-items" aria-label="سفارش‌های این بازه">
      {data.orders.slice(0, 6).map((order, index) => (
        <li key={`${order.store}:${order.at}:${index}`}>
          <span>{order.product}</span>
          <small>{order.customerName ? `${order.customerName} - ` : ''}{when(order)}</small>
        </li>
      ))}
      {data.orders.length > 6 && <li className="muted" aria-label="سفارش‌های بیشتر">…</li>}
    </ul>
  );
}
