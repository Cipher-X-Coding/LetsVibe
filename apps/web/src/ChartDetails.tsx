import { useEffect, useState } from 'react';
import { api, currencyName, type ReportItems } from './api';
import { amountIn, number } from './Filters';

/** Lazy-loaded only for the pointer's current bucket, not for the whole report. */
export function ChartDetails({ path, index, currency, shownCurrency }: {
  path: string; index: number; currency: string; shownCurrency: string;
}) {
  const [data, setData] = useState<ReportItems>();
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    setData(undefined);
    setError('');
    api<ReportItems>(`${path}&bucket=${index}`)
      .then((found) => { if (!stale) setData(found); })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [path, index]);

  if (error) return <span className="error">{error}</span>;
  if (!data) return <span className="muted">در حال بارگذاری کالاها…</span>;
  if (!data.catalog) return <span className="muted">برای دیدن نام کالاها دسترسی تفکیک فروش لازم است.</span>;
  if (!data.items.length) return <span className="muted">کالایی در این بازه ثبت نشده است.</span>;
  const money = currencyName(shownCurrency);
  return (
    <>
      <ul className="bucket-items" aria-label="کالاهای این بازه">
        {data.items.slice(0, 6).map((item) => (
          <li key={`${item.store}:${item.productId}:${item.variationId}`}>
            <span>{item.product}{item.variation && <small> — {item.variation}</small>}</span>
            <small>
              {number(item.quantity)} عدد · {number(item.orders)} سفارش
              {item.amount !== undefined && ` · ${amountIn(currency)(item.amount)} ${money}`}
              {item.storeName && ` · ${item.storeName}`}
            </small>
            {item.attributes.length > 0 && <small>{item.attributes.map((a) => `${a.name}: ${a.value}`).join('، ')}</small>}
          </li>
        ))}
        {data.items.length > 6 && <li className="muted">و {number(data.items.length - 6)} کالای دیگر</li>}
      </ul>
      <small className="muted">اقلام سفارش‌های ثبت‌شده، قبل از مرجوعی.</small>
    </>
  );
}
