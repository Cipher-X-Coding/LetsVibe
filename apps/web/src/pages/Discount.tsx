import { useCallback, useState } from 'react';
import { api, currencyName, type Profit, type ProfitFigures, type Workspace } from '../api';
import { number, StorePage, useLive } from '../Filters';
import { secret } from '../privacy';
import { same } from '../Search';
import { Select, Status } from '../ui';

const WINDOWS = [['7d', 'فروش ۷ روز اخیر'], ['30d', 'فروش ۳۰ روز اخیر'], ['year', 'فروش امسال']] as const;
const STEPS = [5, 10, 15, 20, 30, 40, 50];
const EMPTY = { price: '', cost: '', fee: '', units: '', discount: '۱۰' };
type Values = typeof EMPTY;

/** A typed number, in Persian or Latin digits, with or without thousands marks. */
const typed = (text: string) => (text.trim() ? Number(text.trim()
  .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf))
  .replace(/[٬,\s%٪]/g, '').replace(/[٫/]/g, '.')) : NaN);

/**
 * With the fee a share of the price, a piece earns price × (1 − fee) − cost; a discount lowers only the
 * first part, so the same total profit needs as many more pieces as each one now earns less.
 */
function outcome(price: number, cost: number, fee: number, discount: number) {
  const before = price * (1 - fee / 100) - cost;
  const after = price * (1 - discount / 100) * (1 - fee / 100) - cost;
  return { before, after, times: before > 0 && after > 0 ? before / after : null };
}

interface Choice { key: string; name: string; figures: ProfitFigures }

function View({ path }: { path: string }) {
  const [window, setWindow] = useState<string>('30d');
  const [values, setValues] = useState<Values>(EMPTY);
  const [chosen, setChosen] = useState('');
  const [search, setSearch] = useState('');
  const load = useCallback(() => api<Profit>(`${path}/profit?preset=${window}&compare=previous`), [path, window]);
  const { data, error } = useLive(load);

  const choices: Choice[] = (data?.products ?? []).flatMap((p) => [
    { key: p.key, name: p.name, figures: p },
    ...p.variations.map((v) => ({ key: `${p.key}:${v.name}`, name: `${p.name} — ${v.name}`, figures: v })),
  ]).filter((c) => c.figures.quantity > c.figures.unknownQuantity);
  const words = same(search).trim().split(/\s+/);
  const matches = search.trim() ? choices.filter((c) => words.every((w) => same(c.name).includes(w))) : choices;
  const money = data ? currencyName(data.shownCurrency) : '';
  const decimals = data && ['IRT', 'IRR'].includes(data.shownCurrency) ? 0 : 2;
  const exact = (v: number) => number(v, decimals);
  const amount = (v: number) => secret(exact(v));

  /** Fills the fields from what was really paid and what it cost, over the pieces whose cost is known. */
  const pick = ({ key, figures: f }: Choice) => {
    const units = f.quantity - f.unknownQuantity;
    setChosen(key);
    setSearch('');
    setValues((v) => ({
      ...v,
      price: exact(f.costedSales / units), cost: exact(f.cost / units),
      fee: number(f.costedSales ? (f.fee / f.costedSales) * 100 : 0, 2), units: number(units, 0),
    }));
  };

  const price = typed(values.price);
  const cost = typed(values.cost);
  const fee = typed(values.fee) || 0;
  const units = typed(values.units);
  const discount = typed(values.discount);
  const ready = price > 0 && cost >= 0 && fee >= 0 && fee < 100;
  const asked = ready && discount >= 0 && discount < 100 ? outcome(price, cost, fee, discount) : null;
  /** The discount at which a piece earns nothing. */
  const limit = ready ? (1 - cost / (price * (1 - fee / 100))) * 100 : 0;
  const needed = (times: number) => Math.ceil(units * times - 1e-9);
  const field = (key: keyof Values, label: string, unit: string) => (
    <label className={key === 'price' || key === 'cost' ? 'fee money' : 'fee'}>
      <span>{label}</span>
      <span>
        <input inputMode="decimal" dir="ltr" value={values[key]} maxLength={16}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
        <span className="unit">{unit}</span>
      </span>
    </label>
  );
  const picked = choices.find((c) => c.key === chosen);
  const rates = (data?.gateways ?? []).filter((g) => g.percent);

  return (
    <>
      <div className="toolbar">
        <Select label="اعداد از" icon="calendar" value={window} options={WINDOWS} onChange={(v) => { setWindow(v); setChosen(''); }} />
      </div>
      <Status error={error} loading={!data} />
      {data && (
        <>
          <div className="card">
            <h2>کدام کالا؟</h2>
            {choices.length === 0 ? <p className="muted">در این بازه کالایی با قیمت خرید فروخته نشده است. اعداد را خودتان وارد کنید.</p> : (
              <>
                <input type="search" aria-label="جست‌وجوی کالا" placeholder="نام محصول، رنگ یا سایز…" value={search} onChange={(e) => setSearch(e.target.value)} />
                <div className="choices">
                  {matches.slice(0, search.trim() ? 20 : 6).map((c) => (
                    <button type="button" key={c.key} aria-pressed={c.key === chosen} onClick={() => pick(c)}><bdi>{c.name}</bdi></button>
                  ))}
                </div>
                {search.trim() !== '' && matches.length === 0 && <p className="muted">کالایی با این نام و قیمت خرید پیدا نشد.</p>}
              </>
            )}
          </div>

          <div className="card">
            {picked && <p className="muted">اعداد «<bdi>{picked.name}</bdi>» از فروش واقعی است (میانگین هر عدد، با تخفیف‌هایی که داده شده). هر کدام را می‌توانید عوض کنید.</p>}
            {field('price', 'قیمت فروش هر عدد', money)}
            {field('cost', 'قیمت خرید هر عدد', money)}
            {field('fee', 'کارمزد درگاه', '٪')}
            {rates.length > 0 && (
              <div className="choices">
                {rates.map((g) => (
                  <button type="button" key={g.key} onClick={() => setValues({ ...values, fee: number(g.percent!, 4) })}>{g.name} {number(g.percent!, 2)}٪</button>
                ))}
              </div>
            )}
            {field('units', 'تعداد فروش بدون تخفیف', 'عدد')}
            {field('discount', 'تخفیف', '٪')}
          </div>

          {!ready ? <div className="card"><p className="muted">کالایی را انتخاب کنید، یا قیمت فروش و خرید را وارد کنید.</p></div> : (
            <>
              <div className="card" aria-live="polite">
                {asked === null ? <p className="muted">درصد تخفیف را بین ۰ تا ۹۹ وارد کنید.</p>
                  : asked.before <= 0 ? <p className="error">بدون تخفیف هم این کالا سودی ندارد ({amount(asked.before)} {money} برای هر عدد).</p>
                    : asked.times === null ? (
                      <p className="error">با {number(discount)}٪ تخفیف، هر عدد {amount(-asked.after)} {money} {asked.after < 0 ? 'ضرر می‌دهد' : 'سود دارد'}؛ با هیچ تعدادی سود قبلی برنمی‌گردد.</p>
                    ) : (
                      <>
                        <p className="muted">برای این‌که با {number(discount)}٪ تخفیف سود کم نشود، باید</p>
                        <p className="answer">{units > 0 ? `${number(needed(asked.times), 0)} عدد` : `${number(asked.times, 2)} برابر`} بفروشید</p>
                        <p>{units > 0 && `یعنی ${number(needed(asked.times) - units, 0)} عدد بیشتر از ${number(units, 0)} عدد. `}
                          فروش باید {number((asked.times - 1) * 100, 0)}٪ زیاد شود.</p>
                      </>
                    )}
                <p className="muted">سود هر عدد: {amount(outcome(price, cost, fee, 0).before)} {money}
                  {asked && ` ← با تخفیف ${amount(asked.after)} ${money} (قیمت ${amount(price * (1 - discount / 100))})`}
                  {limit > 0 && `. از ${number(limit, 1)}٪ تخفیف به بالا سودی نمی‌ماند.`}</p>
              </div>

              {limit > 0 && (
                <>
                  <h2>مقایسهٔ تخفیف‌ها</h2>
                  <div className="card">
                    <ul className="rows">
                      {STEPS.map((step) => {
                        const o = outcome(price, cost, fee, step);
                        return (
                          <li key={step}>
                            <div className="top">
                              <span>{number(step)}٪ تخفیف</span>
                              <b>{o.times === null ? <span className="error">{o.after < 0 ? 'ضرر' : 'بدون سود'}</span>
                                : units > 0 ? `${number(needed(o.times), 0)} عدد` : `${number(o.times, 2)} برابر`}</b>
                            </div>
                            <div className="meta">
                              <span className="muted">سود هر عدد {amount(o.after)} {money}</span>
                              {o.times !== null && <span className="muted nowrap">{number((o.times - 1) * 100, 0)}٪ فروش بیشتر</span>}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

export function DiscountPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="ماشین‌حساب تخفیف">{(path) => <View path={path} />}</StorePage>;
}
