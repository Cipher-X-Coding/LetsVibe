import { currencyName, type Customers } from '../api';
import { Figure, number } from '../Filters';
import { Help } from '../ui';

const scores = [1, 2, 3, 4, 5];

/** Lifetime value and relative RFM, using the same complete customer history as the other tabs. */
export function CustomerValue({ data }: { data: Customers }) {
  const money = currencyName(data.shownCurrency);
  const hasMoney = data.ltv.total !== undefined;
  const dimensions = [
    { key: 'recency', name: 'تازگی (R)', average: data.rfm.average.recency, counts: data.rfm.distribution.recency },
    { key: 'frequency', name: 'تکرار (F)', average: data.rfm.average.frequency, counts: data.rfm.distribution.frequency },
    ...(data.rfm.distribution.monetary ? [{
      key: 'monetary', name: 'ارزش پولی (M)', average: data.rfm.average.monetary ?? 0, counts: data.rfm.distribution.monetary,
    }] : []),
  ];
  return (
    <>
      <div className="lead">
        <p className="muted">همهٔ سفارش‌های مشتریان شناخته‌شده، مستقل از بازهٔ بالا؛ چند سفارش در یک روز یک خرید حساب می‌شود.</p>
        <Help>
          <p>LTV جمع مبلغ سفارش پس از مرجوعی است. RFM نسبت به همین مجموعهٔ مشتریان نمرهٔ ۱ تا ۵ می‌گیرد؛ نمرهٔ بالاتر یعنی وضعیت بهتر در آن بعد.</p>
          <p>سفارش بدون موبایل یا ایمیل در این تحلیل مشتری نیست.</p>
        </Help>
      </div>

      <section className="card">
        <h2>ارزش طول عمر مشتری (LTV)</h2>
        {data.ltv.customers === 0 ? <p className="muted">هنوز مشتری‌ای با موبایل یا ایمیل ثبت نشده است.</p> : (
          <>
            <div className="metrics">
              <div className="kpi"><span className="muted">مشتریان</span><b>{number(data.ltv.customers)}</b></div>
              {hasMoney && <>
                <div className="kpi"><span className="muted">کل ارزش ({money})</span><b><Figure value={data.ltv.total!} currency={data.shownCurrency} /></b></div>
                <div className="kpi"><span className="muted">میانگین هر مشتری ({money})</span><b><Figure value={data.ltv.average!} currency={data.shownCurrency} /></b></div>
                <div className="kpi"><span className="muted">میانه ({money})</span><b><Figure value={data.ltv.median!} currency={data.shownCurrency} /></b></div>
              </>}
            </div>
            {!hasMoney && <p className="muted">برای این عضو فقط تعداد مشتریان نشان داده می‌شود؛ مبلغ‌ها در API هم حذف شده‌اند.</p>}
            {hasMoney && data.ltv.top.length > 0 && (
              <div className="card scroll">
                <h3>ده مشتری با بیشترین ارزش طول عمر</h3>
                <table>
                  <thead><tr><th>مشتری</th><th>فروشگاه</th><th>خرید</th><th>تازگی</th><th>LTV ({money})</th><th>RFM (R/F/M)</th></tr></thead>
                  <tbody>{data.ltv.top.map((person) => (
                    <tr key={person.key}>
                      <th scope="row">{person.name}</th>
                      <td>{person.storeName || person.store}</td>
                      <td>{number(person.purchases)}</td>
                      <td>{number(person.recency)} روز</td>
                      <td><Figure value={person.ltv!} currency={data.shownCurrency} /></td>
                      <td>{number(person.rfm.recency, 0)} / {number(person.rfm.frequency, 0)} / {number(person.rfm.monetary, 0)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {hasMoney && data.ltv.top.length === 0 && <p className="muted">فهرست نام‌ها فقط برای دسترسی «سفارش و مشتری با نام و شماره» برگردانده می‌شود.</p>}
          </>
        )}
        <p className="muted">LTV بر پایهٔ مبلغ سفارش پس از مرجوعی است، نه سود؛ برای سود از صفحهٔ «سود» استفاده کنید.</p>
      </section>

      <section className="card">
        <h2>تحلیل RFM</h2>
        <dl className="stats">
          {dimensions.map((dimension) => <div key={dimension.key}><dt>میانگین نمرهٔ {dimension.name}</dt><dd>{number(dimension.average, 1)} از ۵</dd></div>)}
        </dl>
        <div className="card scroll">
          <table>
            <thead><tr><th>بعد</th>{scores.map((score) => <th key={score}>نمرهٔ {number(score, 0)}</th>)}</tr></thead>
            <tbody>{dimensions.map((dimension) => (
              <tr key={dimension.key}><th scope="row">{dimension.name}</th>{dimension.counts.map((count, i) => <td key={i}>{number(count)} نفر</td>)}</tr>
            ))}</tbody>
          </table>
          <p className="muted">هر ستون تعداد مشتریانی است که در آن نمره قرار گرفته‌اند؛ مقادیر برابر نمرهٔ یکسان می‌گیرند.</p>
        </div>
        {data.rfm.bands.length > 0 ? (
          <div className="card scroll">
            <h3>دستهٔ جمعی نمرهٔ R + F + M</h3>
            <table>
              <thead><tr><th>دسته</th><th>مشتریان</th><th>سهم</th></tr></thead>
              <tbody>{data.rfm.bands.map((band) => <tr key={band.key}><th scope="row">{band.name}</th><td>{number(band.customers)}</td><td>{number(band.share, 1)}٪</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="notice">برای پنهان‌ماندن مبلغ‌ها، نمرهٔ پولی و دستهٔ جمعی که به آن وابسته است نشان داده نمی‌شود.</p>}
      </section>
    </>
  );
}
