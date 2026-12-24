import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { AD_CHANNELS, MEDIUMS, type AdChannel } from '../../../api/src/reports/channels';
import { api, currencyName, type SourceReport } from '../api';
import { amountIn, Change, number, range, useLive } from '../Filters';
import { toast } from '../toast';
import { Field, Help, Select, Status } from '../ui';

const LINKS = Object.entries(AD_CHANNELS) as [AdChannel, string][];
const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;

/** Without a marked link, a visit from a story or a message looks like a direct one. */
function LinkMaker({ addresses }: { addresses: SourceReport['addresses'] }) {
  const [address, setAddress] = useState(addresses[0]?.url ?? '');
  const [channel, setChannel] = useState<AdChannel>('instagram');
  const [campaign, setCampaign] = useState('');
  let link = '';
  try {
    const url = new URL(address);
    url.searchParams.set('utm_source', channel);
    url.searchParams.set('utm_medium', MEDIUMS[channel]);
    if (campaign.trim()) url.searchParams.set('utm_campaign', campaign.trim().replace(/\s+/g, '-'));
    link = url.href;
  } catch { /* half-typed */ }
  return (
    <details className="card no-print">
      <summary>ساخت لینک برای تبلیغ</summary>
      <p className="muted">این لینک را در استوری، بیو، پیامک یا تبلیغ بگذارید تا فروشش جدا دیده شود. می‌توانید نشانی صفحهٔ یک کالا را هم وارد کنید.</p>
      <Field label="نشانی صفحه" dir="ltr" value={address} onChange={(e) => setAddress(e.target.value)} />
      <div className="toolbar">
        <Select label="کانال" prefix="کانال: " value={channel} options={LINKS} onChange={setChannel} />
      </div>
      <Field label="نام کمپین (اختیاری)" placeholder="مثلاً yalda" value={campaign} maxLength={60} onChange={(e) => setCampaign(e.target.value)} />
      {link && (
        <>
          <p dir="ltr" className="ad-link">{link}</p>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast('لینک کپی شد'), () => toast('کپی نشد؛ لینک را دستی انتخاب کنید'))}>کپی لینک</button>
        </>
      )}
    </details>
  );
}

export function SourceReportView({ path, ready, query, hide }: { path: string; ready: boolean; query: string; hide: boolean }) {
  const load = useCallback(async () => (ready ? api<SourceReport>(`${path}/sources?${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';

  const row = (r: SourceReport['rows'][number]) => (
    <li key={r.key}>
      <div className="top"><span>{r.name}</span><b>{r.sales === undefined ? `${number(r.orders)} سفارش` : amount(r.sales)}</b></div>
      <div className="bar" style={bar(r.share)} />
      <div className="meta">
        <span className="muted">{r.sales !== undefined && `${number(r.orders)} سفارش · `}{number(r.share, 1)}٪ سفارش‌ها</span>
        {r.sales === undefined ? <Change now={r.orders} before={r.previousOrders} /> : <Change now={r.sales} before={r.previousSales!} />}
      </div>
      {r.profit !== undefined && (
        <div className="meta">
          <span className="muted">سود {amount(r.profit)}{!!r.unknownSales && ` · ${amount(r.unknownSales)} فروش بدون قیمت خرید`}</span>
        </div>
      )}
      {!!r.ad && (
        <dl className="ad">
          <div><dt>هزینهٔ تبلیغ</dt><dd>{amount(r.ad)}</dd></div>
          <div><dt>فروش به ازای هر {money} تبلیغ</dt><dd>{number(r.sales! / r.ad, 1)}</dd></div>
          <div><dt>سود پس از تبلیغ</dt><dd className={r.profit! - r.ad < 0 ? 'negative' : 'up'}><bdi>{amount(r.profit! - r.ad)}</bdi></dd></div>
        </dl>
      )}
      {r.campaigns.length > 0 && (
        <details>
          <summary className="muted">{number(r.campaigns.length)} کمپین</summary>
          <ul className="ledger">
            {r.campaigns.map((c) => (
              <li key={c.name}><span><bdi>{c.name}</bdi><span className="muted block">{number(c.orders)} سفارش{c.profit !== undefined && ` · سود ${amount(c.profit)}`}</span></span>
                {c.sales !== undefined && <span className="nowrap">{amount(c.sales)}</span>}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );

  return (
    <>
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <h2 className="print-only">فروش از کجا آمد</h2>
          <div className="lead">
            <p className="muted">{range(data.period)} · مقایسه با {range(data.comparedPeriod)}</p>
            <Help>
              <p>ووکامرس برای هر سفارش ثبت می‌کند خریدار از کجا وارد سایت شده است. بازدیدی که نشانه‌ای ندارد «مستقیم» حساب می‌شود؛ برای همین در تبلیغ‌ها از لینک نشانه‌دار استفاده کنید.</p>
              <p>هزینهٔ تبلیغ همان هزینه‌هایی است که با دستهٔ «تبلیغات» و کانالشان ثبت کرده‌اید و تاریخشان در این بازه است.</p>
              <p>«گوگل» و «اینستاگرام» بازدید رایگان و تبلیغ را با هم دارند؛ برای جدا دیدن تبلیغ، کمپین‌ها را ببینید.</p>
              <p>سود: فروش کالا منهای قیمت خرید و کارمزد درگاه.</p>
            </Help>
          </div>
          {data.orders > 0 && data.known === 0 && (
            <p className="notice">هنوز منبع هیچ سفارشی نرسیده است. افزونهٔ سایت را به نسخهٔ ۰٫۱۱ یا بالاتر به‌روز کنید و در تنظیمات آن «ارسال دوبارهٔ سفارش‌های قبلی» را بزنید.</p>
          )}
          {!!data.unfiledAds && (
            <p className="notice">{amount(data.unfiledAds)} {money} هزینهٔ تبلیغ کانال ندارد و در هیچ ردیفی حساب نشده. <Link to="/cash">کانالش را انتخاب کنید</Link></p>
          )}
          {data.adsNeedAll && <p className="muted">هزینهٔ تبلیغ مال کل کسب‌وکار است؛ برای دیدنش «همهٔ فروشگاه‌ها» را انتخاب کنید.</p>}
          <div className="card">
            {data.rows.length === 0 ? <p className="muted">در این بازه سفارشی نیست.</p> : <ul className="rows">{data.rows.map(row)}</ul>}
          </div>
          {!hide && data.rows.length > 0 && <p className="muted">مبلغ‌ها: {money}</p>}
          <LinkMaker addresses={data.addresses} />
        </>
      )}
    </>
  );
}
