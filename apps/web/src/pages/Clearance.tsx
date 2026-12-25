import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useImages } from '../Thumb';
import { api, currencyName, type Clearance, type Workspace } from '../api';
import { secret } from '../privacy';
import { number, useLive } from '../Filters';
import { same } from '../Search';
import { Select, Status, Help } from '../ui';

const WINDOWS = [[30, 'بدون فروش در ۳۰ روز'], [60, 'بدون فروش در ۶۰ روز'], [90, 'بدون فروش در ۹۰ روز']] as const;
const PAGE = 30;
const date = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });

/** What is in stock and does not sell, with ways of moving it. */
export function ClearanceList({ path, all, workspace }: { path: string; all: boolean; workspace: Workspace }) {
  const image = useImages(path);
  const [window, setWindow] = useState<number>(60);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [params, setParams] = useSearchParams();
  const scenarioRequested = params.has('discount') || params.has('quantity');
  const scenarioQuery = scenarioRequested
    ? `&discount=${encodeURIComponent(params.get('discount') ?? '0')}${params.get('quantity') ? `&quantity=${encodeURIComponent(params.get('quantity')!)}` : ''}`
    : '';
  const [scenarioOpen, setScenarioOpen] = useState(scenarioRequested);
  const [discountDraft, setDiscountDraft] = useState(params.get('discount') ?? '0');
  const [quantityDraft, setQuantityDraft] = useState(params.get('quantity') ?? '');
  const [scenarioError, setScenarioError] = useState('');
  const paramKey = params.toString();
  useEffect(() => {
    setScenarioOpen(params.has('discount') || params.has('quantity'));
    setDiscountDraft(params.get('discount') ?? '0');
    setQuantityDraft(params.get('quantity') ?? '');
  }, [paramKey]);
  const load = useCallback(() => api<Clearance>(`${path}/clearance?window=${window}${scenarioQuery}`), [path, window, scenarioQuery]);
  const { data, error } = useLive(load);
  const words = same(search).trim().split(/\s+/);
  const listed = data?.rows.filter((r) => words.every((w) => same(`${r.product} ${r.variation}`).includes(w))) ?? [];
  const money = data ? currencyName(data.currency) : '';
  const showMoney = !workspace.hideAmounts;
  const amountFor = (v: number, currency: string, decimals = 0) => `${secret(number(v, decimals))} ${currencyName(currency)}`;
  const amount = (v: number, decimals = 0) => `${secret(number(v, decimals))} ${money}`;

  const toggleScenario = () => {
    setScenarioError('');
    if (scenarioOpen) {
      setScenarioOpen(false);
      const next = new URLSearchParams(params);
      next.delete('discount'); next.delete('quantity');
      setParams(next);
    } else {
      setScenarioOpen(true);
      setDiscountDraft(params.get('discount') ?? '0');
      setQuantityDraft(params.get('quantity') ?? '');
    }
  };
  const calculate = (event: FormEvent) => {
    event.preventDefault();
    const discount = Number(discountDraft);
    const quantity = quantityDraft.trim() ? Number(quantityDraft) : undefined;
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      setScenarioError('درصد تخفیف باید بین ۰ تا ۱۰۰ باشد.'); return;
    }
    if (quantity !== undefined && (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9)) {
      setScenarioError('تعداد باید عددی مثبت باشد.'); return;
    }
    setScenarioError('');
    const next = new URLSearchParams(params);
    next.set('discount', String(discount));
    if (quantity === undefined) next.delete('quantity'); else next.set('quantity', String(quantity));
    setScenarioOpen(true);
    setParams(next);
  };

  return (
    <>
      <div className="toolbar">
        <Select label="مدت بدون فروش" icon="calendar" value={window} options={WINDOWS} onChange={(v) => { setWindow(v); setLimit(PAGE); }} />
        <button type="button" className="link" aria-expanded={scenarioOpen} onClick={toggleScenario}>سناریوی تخفیف</button>
      </div>
      {scenarioOpen && (
        <form className="scenario-panel" onSubmit={calculate}>
          <label className="field"><span>تخفیف فرضی (%)</span>
            <input type="number" min="0" max="100" step="0.1" dir="ltr" inputMode="decimal" value={discountDraft} onChange={(e) => setDiscountDraft(e.target.value)} />
          </label>
          <label className="field"><span>سقف تعداد برای هر کالا (اختیاری)</span>
            <input type="number" min="1" max="1000000000" step="any" dir="ltr" inputMode="decimal" placeholder="همهٔ موجودی" value={quantityDraft} onChange={(e) => setQuantityDraft(e.target.value)} />
          </label>
          <div className="follow-actions"><button className="primary" type="submit">محاسبهٔ فرضی</button><button type="button" onClick={toggleScenario}>بستن</button></div>
          <p className="muted">این سناریو فقط یک محاسبهٔ خواندنی است؛ تخفیف، سفارش یا موجودی تغییر نمی‌کند.</p>
          {scenarioError && <p className="error" role="alert">{scenarioError}</p>}
        </form>
      )}
      <Status error={error || scenarioError} loading={!data} />
      {data && data.missing.length > 0 && <p className="notice">موجودی {all ? `«${data.missing.join('»، «')}»` : 'این فروشگاه'} هنوز نرسیده است.</p>}
      {data && (
        <>
          <div className="lead">
          <p className="muted">
            {number(data.rows.length)} کالا موجود است و در {number(data.window)} روز اخیر فروشی نداشته.
            {showMoney && data.tied !== undefined && data.tied > 0 && <> حدود <b>{amount(data.tied)}</b> (به قیمت خرید) ارزش این کالاهای راکد است.</>}
            {showMoney && data.estimatedTied !== undefined && data.estimatedTied > 0 && <> از این مبلغ <b>{amount(data.estimatedTied)}</b> برآوردی است و از آخرین سفارش آمده.</>}
            {(data.unknownCost > 0 || data.uncounted > 0) && <span> ارزش {number(data.unknownCost)} کالا با قیمت خرید نامشخص و تعداد {number(data.uncounted)} کالا بدون عدد موجودی حساب نشده است.</span>}
          </p>
          <Help><p>کالای تازه‌اضافه‌شده هم ممکن است در این فهرست باشد. ارزش راکد با قیمت خرید فعلی موجودی حساب می‌شود و در نبود آن از آخرین سفارش می‌آید؛ موارد برآوردی و نامشخص جدا نوشته می‌شوند. تخفیف با آخرین قیمت خرید و بیشترین کارمزد درگاه حساب می‌شود.</p></Help>
          </div>
          {data.scenario && (
            <section className="notice scenario-summary" aria-label="خلاصهٔ سناریوی فرضی">
              <b>سناریوی فرضی: {number(data.scenario.discount)}٪ تخفیف</b>
              <p>هیچ چیز در فروشگاه تغییر نکرد. جمع تعداد تعیین‌شده برای ردیف‌ها: {number(data.scenario.sellableQuantity)}.
                {data.scenario.requestedQuantity !== null && ` سقف درخواستی برای هر کالا: ${number(data.scenario.requestedQuantity)}.`}
                {data.scenario.unknownQuantity > 0 && ` ${number(data.scenario.unknownQuantity)} ردیف بدون عدد موجودی.`}
              </p>
              {showMoney && data.scenario.profits?.map((profit) => <p key={profit.currency}>سود فرضی قابل محاسبه: <b>{amountFor(profit.amount, profit.currency, 2)}</b></p>)}
              {data.scenario.unknownCost > 0 && <p className="muted">برای {number(data.scenario.unknownCost)} ردیف قیمت خرید نامشخص است؛ سود آن‌ها محاسبه نشده.</p>}
            </section>
          )}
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
                        <span className="muted">{r.lastSale ? `آخرین فروش ${date(r.lastSale)}` : 'فروشی از آن ثبت نشده'}{showMoney && r.price !== undefined && ` · ${amount(r.price)}`}</span>
                        {showMoney && r.tied !== undefined && <span className="muted nowrap">ارزش راکد: {amount(r.tied)}{r.costSource === 'order' ? ' · از آخرین سفارش' : ''}{r.estimated ? ' · برآوردی' : ''}</span>}
                      </div>
                      {r.partner && (
                        <div>
                          بسته‌بندی با <b><bdi>{r.partner.name}</bdi></b>
                          <span className="muted"> ({r.partner.together > 0 ? `${number(r.partner.together)} بار با هم خریده شده‌اند` : 'پرفروش فعلی'})</span>
                        </div>
                      )}
                      {showMoney && r.discount && (
                        <div>
                          {r.discount.suggested !== null
                            ? <>تخفیف پیشنهادی <b>{number(r.discount.suggested)}٪</b><span className="muted"> (تا {number(r.discount.max)}٪ ضرر نمی‌دهد)</span></>
                            : <span className="muted">{r.discount.max > 0 ? `جای تخفیف کم است: حداکثر ${number(r.discount.max)}٪` : 'با این قیمت سودی ندارد؛ تخفیف یعنی ضرر'}</span>}
                        </div>
                      )}
                      {r.scenario && (
                        <div className="scenario-row">
                          <b>سناریوی {number(r.scenario.discount)}٪ تخفیف</b>
                          <span className="muted"> تعداد قابل‌فروش: {r.scenario.sellableQuantity === null ? 'نامشخص' : number(r.scenario.sellableQuantity)}</span>
                          {showMoney && r.scenario.price !== undefined && <span className="muted"> · قیمت فرضی هر عدد: {amountFor(r.scenario.price, r.scenario.currency, 2)}</span>}
                          {showMoney && r.scenario.unitProfit !== undefined && <span className="muted"> · سود هر عدد: {amountFor(r.scenario.unitProfit, r.scenario.currency, 2)}</span>}
                          {showMoney && r.scenario.profit !== undefined && <span className="muted"> · سود فرضی: {amountFor(r.scenario.profit, r.scenario.currency, 2)}{r.scenario.baselineProfit !== undefined && ` (بدون تخفیف: ${amountFor(r.scenario.baselineProfit, r.scenario.currency, 2)})`}</span>}
                          {showMoney && r.scenario.feePercent !== undefined && <span className="muted"> · کارمزد فرض‌شده: {number(r.scenario.feePercent)}٪</span>}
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
