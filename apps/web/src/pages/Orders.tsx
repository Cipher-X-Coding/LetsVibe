import { useCallback } from 'react';
import { api, currencyName, type GatewaySuccess, type Together } from '../api';
import { amountIn, Change, number, range, useLive } from '../Filters';
import { Status, Help } from '../ui';

interface Props { path: string; ready: boolean; query: string; hide: boolean }

const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;

/** How many of the orders placed through each gateway ended in a sale. */
export function GatewayReport({ path, ready, query, hide }: Props) {
  const load = useCallback(async () => (ready ? api<GatewaySuccess>(`${path}/gateway-success?${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';
  const row = (g: GatewaySuccess['total'], name: string) => (
    <li key={name}>
      <div className="top"><span>{name}</span><b>{g.rate === null ? '—' : `${number(g.rate, 1)}٪ موفق`}</b></div>
      {g.rate !== null && <div className="bar" style={bar(g.rate)} />}
      <div className="meta">
        <span className="muted">
          {number(g.paid)} موفق · {number(g.failed)} ناموفق · {number(g.cancelled)} لغو
          {g.waiting > 0 && ` · ${number(g.waiting)} در انتظار`}
        </span>
        {g.rate !== null && g.previousRate !== null && <Change now={g.rate} before={g.previousRate} />}
      </div>
      {!hide && !!g.lost && <div className="meta"><span className="muted">سفارش‌های ناموفق و لغوشده: {amount(g.lost)} {money}</span></div>}
    </li>
  );
  return (
    <>
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <h2 className="print-only">موفقیت درگاه‌ها</h2>
          <div className="lead"><p className="muted">{range(data.period)} · مقایسه با {range(data.comparedPeriod)}</p><Help><p>درصد موفق از سفارش‌های ثبت‌شده در این بازه است و «در انتظار»ها در آن حساب نمی‌شوند. ووکامرس برای هر سفارش فقط درگاهِ آخرین تلاش را نگه می‌دارد.</p></Help></div>
          <div className="card">
            {data.rows.length === 0 ? <p className="muted">در این بازه سفارشی نیست.</p> : (
              <ul className="rows">
                {row(data.total, 'همهٔ درگاه‌ها')}
                {data.rows.map((g) => row(g, g.name))}
              </ul>
            )}
          </div>
        </>
      )}
    </>
  );
}

/** Products that turn up in the same order. */
export function TogetherReport({ path, ready, query }: Props) {
  const load = useCallback(async () => (ready ? api<Together>(`${path}/together?${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  return (
    <>
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <h2 className="print-only">خرید با هم</h2>
          <p className="muted">{range(data.period)} · از {number(data.orders)} سفارش، {number(data.multiple)} سفارش ({number(data.multipleShare, 1)}٪) بیش از یک محصول داشته است.</p>
          <div className="card">
            {data.rows.length === 0 ? <p className="muted">در این بازه هیچ دو محصولی دست‌کم دو بار با هم خریده نشده‌اند. بازهٔ بلندتری را امتحان کنید.</p> : (
              <ul className="rows">
                {data.rows.map((p) => (
                  <li key={p.key}>
                    <div className="top"><span>{p.a} + {p.b}</span><b>{number(p.orders)} سفارش</b></div>
                    <div className="bar" style={bar(p.ofA)} />
                    <div className="meta"><span className="muted">{number(p.ofA, 1)}٪ خریداران «{p.a}» «{p.b}» را هم خریده‌اند.</span></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </>
  );
}
