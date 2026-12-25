import { useCallback, useState } from 'react';
import { useImages } from '../Thumb';
import { api, currencyName, type Clearance } from '../api';
import { secret } from '../privacy';
import { number, useLive } from '../Filters';
import { same } from '../Search';
import { Select, Status, Help } from '../ui';

const WINDOWS = [[30, 'بدون فروش در ۳۰ روز'], [60, 'بدون فروش در ۶۰ روز'], [90, 'بدون فروش در ۹۰ روز']] as const;
const PAGE = 30;
const date = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });

/** What is in stock and does not sell, with ways of moving it. */
export function ClearanceList({ path, all }: { path: string; all: boolean }) {
  const image = useImages(path);
  const [window, setWindow] = useState<number>(60);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(() => api<Clearance>(`${path}/clearance?window=${window}`), [path, window]);
  const { data, error } = useLive(load);
  const words = same(search).trim().split(/\s+/);
  const listed = data?.rows.filter((r) => words.every((w) => same(`${r.product} ${r.variation}`).includes(w))) ?? [];
  const money = data ? currencyName(data.currency) : '';
  const amount = (v: number) => `${secret(number(v, 0))} ${money}`;

  return (
    <>
      <div className="toolbar">
        <Select label="مدت بدون فروش" icon="calendar" value={window} options={WINDOWS} onChange={(v) => { setWindow(v); setLimit(PAGE); }} />
      </div>
      <Status error={error} loading={!data} />
      {data && data.missing.length > 0 && <p className="notice">موجودی {all ? `«${data.missing.join('»، «')}»` : 'این فروشگاه'} هنوز نرسیده است.</p>}
      {data && (
        <>
          <div className="lead">
          <p className="muted">
            {number(data.rows.length)} کالا موجود است و در {number(data.window)} روز اخیر فروشی نداشته.
            {data.tied !== undefined && data.tied > 0 && <> حدود <b>{amount(data.tied)}</b> (به قیمت خرید) ارزش این کالاهای راکد است.</>}
            {data.estimatedTied !== undefined && data.estimatedTied > 0 && <> از این مبلغ <b>{amount(data.estimatedTied)}</b> برآوردی است و از آخرین سفارش آمده.</>}
            {(data.unknownCost > 0 || data.uncounted > 0) && <span> ارزش {number(data.unknownCost)} کالا با قیمت خرید نامشخص و تعداد {number(data.uncounted)} کالا بدون عدد موجودی حساب نشده است.</span>}
          </p>
          <Help><p>کالای تازه‌اضافه‌شده هم ممکن است در این فهرست باشد. ارزش راکد با قیمت خرید فعلی موجودی حساب می‌شود و در نبود آن از آخرین سفارش می‌آید؛ موارد برآوردی و نامشخص جدا نوشته می‌شوند. تخفیف با آخرین قیمت خرید و بیشترین کارمزد درگاه حساب می‌شود.</p></Help>
          </div>
          <div className="card">
            {data.rows.length === 0 ? <p className="muted">کالای راکدی نیست.</p> : (
              <>
                <input type="search" aria-label="جست‌وجوی کالا" placeholder="نام محصول، رنگ یا سایز…" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
                <ul className="rows">
                  {listed.slice(0, limit).map((r) => (
                    <li key={r.key}>
                      <div className="top">
                        <span>{image(r.key)}<bdi>{r.product}</bdi>{r.variation && <> — <bdi>{r.variation}</bdi></>}{all && <span className="muted"> · {r.storeName}</span>}</span>
                        <b>{r.quantity === null ? 'موجود' : `${number(r.quantity)} عدد`}</b>
                      </div>
                      <div className="meta">
                        <span className="muted">{r.lastSale ? `آخرین فروش ${date(r.lastSale)}` : 'فروشی از آن ثبت نشده'}{r.price !== undefined && ` · ${amount(r.price)}`}</span>
                        {r.tied !== undefined && <span className="muted nowrap">ارزش راکد: {amount(r.tied)}{r.costSource === 'order' ? ' · از آخرین سفارش' : ''}{r.estimated ? ' · برآوردی' : ''}</span>}
                      </div>
                      {r.partner && (
                        <div>
                          بسته‌بندی با <b><bdi>{r.partner.name}</bdi></b>
                          <span className="muted"> ({r.partner.together > 0 ? `${number(r.partner.together)} بار با هم خریده شده‌اند` : 'پرفروش فعلی'})</span>
                        </div>
                      )}
                      {r.discount && (
                        <div>
                          {r.discount.suggested !== null
                            ? <>تخفیف پیشنهادی <b>{number(r.discount.suggested)}٪</b><span className="muted"> (تا {number(r.discount.max)}٪ ضرر نمی‌دهد)</span></>
                            : <span className="muted">{r.discount.max > 0 ? `جای تخفیف کم است: حداکثر ${number(r.discount.max)}٪` : 'با این قیمت سودی ندارد؛ تخفیف یعنی ضرر'}</span>}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {listed.length === 0 && <p className="muted">چیزی با این نام پیدا نشد.</p>}
                {listed.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
