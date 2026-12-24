import { useState, useRef } from 'react';
import { SEASONS } from '../../../api/src/cash/categories';
import { api, type BooksReport } from '../api';
import { DatePicker, jalaliText } from '../DatePicker';
import { number } from '../Filters';
import { same } from '../Search';
import { stamp } from '../celebrate';
import { removeLater, useRemoved } from '../toast';
import { Field, Form, Select } from '../ui';

/** The reports of the books that are not month-by-month tables. */
interface Props { d: BooksReport; amount: (v: number) => string; money: string }
interface Editing extends Props { path: string; done: () => Promise<void> }

const PAGE = 50;
const year = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const digits = (text: string) => text.replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) & 0xf)).replace(/[^0-9]/g, '').slice(0, 15);
const typed = (text: string) => text && Number(text).toLocaleString('fa-IR');

const Lines = ({ rows, amount }: { rows: [string, number][]; amount: (v: number) => string }) => (
  <>{rows.filter(([, v]) => v !== 0).map(([label, v]) => <li key={label}><span>{label}</span><bdi dir="ltr">{amount(v)}</bdi></li>)}</>
);

export function Balance({ d, amount, money, path, done, part }: Editing & { part: boolean }) {
  const sheet = d.balanceSheet;
  const [assets, setAssets] = useState(String(Math.round(sheet.openings.assets) || ''));
  const [loans, setLoans] = useState(String(Math.round(sheet.openings.loans) || ''));
  const side = (title: string, lines: { label: string; amount: number }[], label: string, total: number) => (
    <div className="card">
      <h3>{title}</h3>
      <ul className="sum">
        <Lines rows={lines.map((l) => [l.label, l.amount])} amount={amount} />
        <li className="total"><span>{label}</span><span className="nowrap"><bdi dir="ltr">{amount(total)}</bdi> {money}</span></li>
      </ul>
    </div>
  );
  return (
    <>
      <p className="muted">وضعیت امروز، {jalaliText(d.today)}</p>
      {part && <p className="notice">سهم این دسته است؛ موجودی انبار و مانده‌های اول دوره مشترک‌اند و اینجا نیامده‌اند.</p>}
      {side('دارایی‌ها', sheet.assets, 'جمع دارایی‌ها', sheet.totalAssets)}
      {side('بدهی‌ها', sheet.liabilities, 'جمع بدهی‌ها', sheet.totalLiabilities)}
      <div className="card">
        <ul className="sum">
          <li className="total"><span>خالص دارایی (سرمایه)</span><span className={`nowrap ${sheet.equity < 0 ? 'negative' : ''}`}><bdi dir="ltr">{amount(sheet.equity)}</bdi> {money}</span></li>
        </ul>
        <p className="muted">دارایی‌ها منهای بدهی‌ها. از چیزهای ثبت‌شده ساخته می‌شود، نه از دفتر دوطرفه؛ استهلاک تجهیزات حساب نشده است.</p>
        {!part && d.inventory.unknownPieces > 0 && <p className="notice">{number(d.inventory.unknownPieces)} عدد از انبار قیمت خرید ندارد و در دارایی‌ها نیامده است.</p>}
      </div>
      {!part && <details className="card no-print">
        <summary>مانده‌های اول دوره</summary>
        <Form submit="ذخیره" saved="مانده‌ها ذخیره شد" onSubmit={async () => { await api(`${path}/openings`, 'PUT', { assets: Number(assets), loans: Number(loans) }); await done(); }}>
          <p className="muted">آنچه در تاریخ شروع داشتید یا بدهکار بودید. پول حساب آن روز را در «هزینه و خرید» با نوع «آوردهٔ سرمایه» ثبت کنید.</p>
          <Field label={`ارزش تجهیزات و دارایی‌ها (${money})`} inputMode="numeric" dir="ltr" value={typed(assets)} onChange={(e) => setAssets(digits(e.target.value))} />
          <Field label={`ماندهٔ وام‌ها (${money})`} inputMode="numeric" dir="ltr" value={typed(loans)} onChange={(e) => setLoans(digits(e.target.value))} />
        </Form>
      </details>}
    </>
  );
}

export function Parties({ d, amount, money }: Props) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const words = same(search).trim().split(/\s+/);
  const listed = d.parties.filter((p) => words.every((w) => same(p.name).includes(w)));
  return (
    <>
      <input className="party-search no-print" type="search" aria-label="جستجوی طرف حساب" placeholder="جستجوی نام" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
      <div className="card">
        {listed.length === 0 ? <p className="muted">طرف حسابی نیست. نام طرف حساب را هنگام ثبت خرید، هزینه یا چک بنویسید.</p> : (
          <ul className="ledger">
            {listed.slice(0, limit).map((p) => (
              <li className="cheque" key={p.name}>
                <button type="button" className="party" aria-expanded={open === p.name} onClick={() => setOpen(open === p.name ? '' : p.name)}>
                  <span><b>{p.name}</b>
                    <span className="muted block">{[p.bought !== 0 && `خرید ${amount(p.bought)} · پرداخت ${amount(p.paid)}`, p.chequesIn > 0 && `چک او در جریان ${amount(p.chequesIn)}`].filter(Boolean).join(' · ')}</span></span>
                  <span className="end">
                    {p.owed > 0 && <span className="block negative">بدهی ما {amount(p.owed)}</span>}
                    {p.chequesOut > 0 && <span className="block">چک ما {amount(p.chequesOut)}</span>}
                    {p.bounced > 0 && <span className="block negative">چک برگشتی او {amount(p.bounced)}</span>}
                  </span>
                </button>
                {open === p.name && (
                  <ul className="ledger moves">
                    {p.moves.map((m, i) => <li key={i}><span>{m.title}<span className="muted block">{jalaliText(m.date)}</span></span><span className="nowrap">{amount(m.amount)}</span></li>)}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
        {listed.length > limit && <button type="button" className="link no-print" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
        <p className="muted">مبلغ‌ها به {money} است.</p>
      </div>
    </>
  );
}

export function Vat({ d, amount, money }: Props) {
  const { seasons, paid, owed } = d.vat;
  return (
    <>
      <div className="card">
        <ul className="sum">
          <li className="total"><span>{owed < 0 ? 'اعتبار مالیاتی' : 'ماندهٔ قابل پرداخت'}</span><span className="nowrap">{amount(Math.abs(owed))} {money}</span></li>
          {paid > 0 && <li><span>تا امروز پرداخت کرده‌اید</span><span>{amount(paid)}</span></li>}
        </ul>
      </div>
      {seasons.map((s) => (
        <div className="card" key={`${s.year}${s.season}`}>
          <h3>{SEASONS[s.season - 1]} {year(s.year)}</h3>
          <ul className="sum">
            <li><span>فروش بدون مالیات</span><span>{amount(s.base)}</span></li>
            <li><span>مالیات فروش</span><span>{amount(s.output)}</span></li>
            <li><span>مالیات خرید و هزینه</span><bdi dir="ltr">{s.input > 0 && '−'}{amount(s.input)}</bdi></li>
            <li className="total"><span>{s.net < 0 ? 'اعتبار این فصل' : 'مالیات این فصل'}</span><span>{amount(Math.abs(s.net))}</span></li>
          </ul>
        </div>
      ))}
      <p className="muted">مالیات فروش از سفارش‌های سایت و چک‌های فروش خوانده می‌شود؛ اگر ووکامرس مالیات ثبت نمی‌کند، صفر دیده می‌شود. پرداخت به ادارهٔ مالیات را با نوع «پرداخت مالیات ارزش افزوده» ثبت کنید. پیش از اظهارنامه با حسابدار تطبیق دهید.</p>
    </>
  );
}

export function StockValue({ d, amount, money }: Props) {
  const [limit, setLimit] = useState(PAGE);
  const s = d.inventory;
  return (
    <>
      <div className="card">
        <ul className="sum">
          <li className="total"><span>ارزش انبار به قیمت خرید</span><span className="nowrap">{amount(s.value)} {money}</span></li>
          <li><span>تعداد کالای قیمت‌دار</span><span>{number(s.pieces)}</span></li>
          {s.estimatedValue > 0 && <li><span>از آن، با قیمت آخرین فروش</span><span>{amount(s.estimatedValue)}</span></li>}
        </ul>
        {(s.unknownPieces > 0 || s.uncounted > 0) && (
          <p className="notice">
            {s.unknownPieces > 0 && `${number(s.unknownPieces)} عدد قیمت خرید ندارد. `}
            {s.uncounted > 0 && `تعداد ${number(s.uncounted)} کالا در سایت ثبت نمی‌شود. `}
            این‌ها در ارزش انبار نیامده‌اند.
          </p>
        )}
      </div>
      {s.rows.length > 0 && (
        <div className="card">
          <ul className="ledger">
            {s.rows.slice(0, limit).map((r, i) => (
              <li key={i}><span>{r.product}<span className="muted block">{number(r.quantity)} عدد{r.estimated && ' · قیمت آخرین فروش'}</span></span><span className="nowrap">{amount(r.value)}</span></li>
            ))}
          </ul>
          {s.rows.length > limit && <button type="button" className="link no-print" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
        </div>
      )}
    </>
  );
}

export function Reconcile({ d, amount, money, path, done }: Editing) {
  const r = d.reconciliation;
  const [gateway, setGateway] = useState(r.names[0] ?? '');
  const [value, setValue] = useState('');
  const [date, setDate] = useState(today);
  const removed = useRemoved();
  const form = useRef<HTMLDivElement>(null);
  return (
    <>
      {r.names.length > 0 && (
        <div className="card no-print" ref={form}>
          <h3>ثبت واریزی که در حساب دیدید</h3>
          <Form submit="ثبت واریز" onSubmit={async () => {
            const down = stamp('واریز ثبت شد', form.current!);
            await api(`${path}/deposits`, 'POST', { gateway: gateway || r.names[0], amount: Number(value), date });
            down();
            setValue('');
            await done();
          }}>
            <div className="toolbar">
              <Select label="درگاه" prefix="درگاه: " value={gateway} options={r.names.map((n) => [n, n] as const)} onChange={setGateway} />
              <DatePicker label="تاریخ واریز" value={date} onChange={setDate} />
            </div>
            <Field label={`مبلغ (${money})`} inputMode="numeric" dir="ltr" required value={typed(value)} onChange={(e) => setValue(digits(e.target.value))} />
          </Form>
        </div>
      )}
      {r.gateways.map((g) => (
        <div className="card" key={g.name}>
          <h3>{g.name}</h3>
          <ul className="ledger">
            {g.months.map((m) => (
              <li key={m.from}>
                <span><b>{jalaliText(m.from).split(' ').slice(1).join(' ')}</b><span className="muted block">باید {amount(m.expected)} · ثبت‌شده {amount(m.actual)}</span></span>
                <span className={`end ${m.actual && m.difference < 0 ? 'negative' : ''}`}>
                  {m.actual === 0 ? <span className="muted">ثبت نشده</span> : m.difference === 0 ? 'برابر' : <>{m.difference < 0 ? 'کمتر' : 'بیشتر'} {amount(Math.abs(m.difference))}</>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="muted">«باید» از فروش‌ها و تنظیمات تسویه و کارمزد هر درگاه حساب شده است. اختلاف یعنی کارمزد یا زمان تسویه با تنظیمات نمی‌خواند، یا پولی نرسیده. ثبت واریز، موجودی نقدی را تغییر نمی‌دهد.</p>
      {r.deposits.length > 0 && (
        <div className="card">
          <h3>واریزهای ثبت‌شده</h3>
          <ul className="ledger">
            {r.deposits.filter((x) => !removed.has(x.id)).map((x) => (
              <li key={x.id}>
                <span>{x.gateway}<span className="muted block">{jalaliText(x.date)}</span></span>
                <span className="nowrap">{amount(x.amount)} <button type="button" className="ghost danger no-print"
                  onClick={() => removeLater(x.id, `واریز ${x.gateway} حذف می‌شود`, () => api(`${path}/deposits/${x.id}`, 'DELETE'), done)}>حذف</button></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
