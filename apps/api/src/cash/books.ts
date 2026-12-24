import { jalaliDate } from '../reports/export.service.js';
import type { Table, Value } from '../reports/files.js';
import { dayNumber, MONTHS, toJalali } from '../reports/jalali.js';
import { CATEGORIES, FLOWS, FLOWS_IN, SEASONS, type Flow } from './categories.js';
import { comparisonLines, statementLines } from './lines.js';
import type { CashService } from './cash.service.js';

type Books = Awaited<ReturnType<CashService['books']>>;

export function booksTables(books: Books): Table[] {
  const money = books.currency === 'IRT' ? 'تومان' : books.currency === 'IRR' ? 'ریال' : books.currency;
  const month = (iso: string) => { const d = toJalali(dayNumber(iso)); return `${MONTHS[d.month - 1]} ${d.year}`; };
  const heads = books.months.map((m) => month(m.from));
  const round = (v: number) => Math.round(v * 100) / 100;
  const sum = (values: number[]) => round(values.reduce((a, b) => a + b, 0));
  const row = (label: string, values: number[]): Value[] => [label, ...values.map(round), sum(values)];
  const statements = books.months.map((m) => m.statement);
  const categories = statementLines(statements).filter((l) => l.category !== undefined);
  const columns = books.comparison;
  const compared: Table[] = columns.length ? [{ name: 'مقایسهٔ دسته‌ها', rows: [
    [`شرح (${money})`, ...columns.map((c) => c.name)],
    ...comparisonLines(columns).map((l): Value[] => [l.label, ...l.values.map(round)]),
  ] }] : [];
  return [
    ...compared,
    { name: 'سود و زیان', rows: [
      [`شرح (${money})`, ...heads, 'جمع'],
      ...statementLines(statements).map((l) => row(l.label, statements.map(l.of))),
      row('فروش بدون قیمت خرید (در سود نیامده)', statements.map((s) => s.unknownSales + s.chequeUnknown)),
    ] },
    { name: 'گردش وجوه نقد', rows: [
      [`شرح (${money})`, ...heads],
      ['موجودی اول دوره', ...books.months.map((m) => m.flow.opening)],
      ...(Object.keys(FLOWS) as Flow[]).map((f): Value[] =>
        [FLOWS[f], ...books.months.map((m) => (FLOWS_IN.includes(f) ? m.flow.by[f] : -m.flow.by[f] || 0))]),
      ['موجودی پایان دوره', ...books.months.map((m) => m.flow.closing)],
    ] },
    { name: 'طلب و بدهی', rows: [
      ['نوع', 'سررسید', 'شرح', `مبلغ (${money})`],
      ...books.dues.receivable.map((d): Value[] => ['دریافتنی', jalaliDate(d.date), d.title, d.amount]),
      ...books.dues.payable.map((d): Value[] => ['پرداختنی', jalaliDate(d.date), d.title, d.amount]),
    ] },
    { name: 'ریز هزینه‌ها', rows: [
      ['تاریخ', 'دسته', 'شرح', `مبلغ (${money})`],
      ...[...statements].reverse().flatMap((s) => s.items).map((i): Value[] => [jalaliDate(i.date), CATEGORIES[i.category], i.title, i.amount]),
    ] },
    { name: 'هزینه به تفکیک دسته', rows: [
      [`دسته (${money})`, ...heads, 'جمع'],
      ...categories.map((l) => row(l.label, statements.map((s) => -l.of(s)))),
      row('جمع هزینه‌ها', statements.map((s) => s.expenses)),
    ] },
    { name: 'ترازنامه', rows: [
      ['شرح', `مبلغ (${money})`],
      ...books.balanceSheet.assets.map((l): Value[] => [l.label, l.amount]),
      ['جمع دارایی‌ها', books.balanceSheet.totalAssets],
      ...books.balanceSheet.liabilities.map((l): Value[] => [l.label, l.amount]),
      ['جمع بدهی‌ها', books.balanceSheet.totalLiabilities],
      ['خالص دارایی (سرمایه)', books.balanceSheet.equity],
    ] },
    { name: 'مالیات ارزش افزوده', rows: [
      ['فصل', `فروش بدون مالیات (${money})`, 'مالیات فروش', 'مالیات خرید و هزینه', 'تفاوت'],
      ...books.vat.seasons.map((s): Value[] => [`${SEASONS[s.season - 1]} ${s.year}`, s.base, s.output, s.input, s.net]),
      ['پرداخت‌شده', null, null, null, books.vat.paid],
      ['ماندهٔ قابل پرداخت', null, null, null, books.vat.owed],
    ] },
    { name: 'طرف‌حساب‌ها', rows: [
      ['طرف حساب', `خرید از او (${money})`, 'پرداخت‌شده', 'بدهی ما', 'چک پرداختی در جریان', 'چک دریافتی در جریان', 'چک برگشتی او'],
      ...books.parties.map((p): Value[] => [p.name, p.bought, p.paid, p.owed, p.chequesOut, p.chequesIn, p.bounced]),
    ] },
    { name: 'گردش طرف‌حساب‌ها', rows: [
      ['طرف حساب', 'تاریخ', 'شرح', `مبلغ (${money})`],
      ...books.parties.flatMap((p) => p.moves.map((m): Value[] => [p.name, jalaliDate(m.date), m.title, m.amount])),
    ] },
    { name: 'ارزش انبار', rows: [
      ['کالا', 'تعداد', `ارزش به قیمت خرید (${money})`, 'منبع قیمت'],
      ...books.inventory.rows.map((r): Value[] => [r.product, r.quantity, r.value, r.estimated ? 'آخرین فروش' : 'سایت']),
    ] },
    { name: 'تطبیق درگاه', rows: [
      ['درگاه', 'ماه', `باید واریز می‌شد (${money})`, 'واریز ثبت‌شده', 'اختلاف'],
      ...books.reconciliation.gateways.flatMap((g) => g.months.map((m): Value[] => [g.name, month(m.from), m.expected, m.actual, m.difference])),
    ] },
    { name: 'دفتر تراکنش‌ها', rows: [
      ['تاریخ', 'نوع', 'دسته', 'شرح', `دریافت (${money})`, `پرداخت (${money})`, `مانده (${money})`],
      ...books.ledger.map((l): Value[] => [
        jalaliDate(l.date), FLOWS[l.flow], l.category === null ? '' : CATEGORIES[l.category], l.title,
        l.amount > 0 ? l.amount : null, l.amount < 0 ? -l.amount : null, l.balance,
      ]),
    ] },
  ];
}
