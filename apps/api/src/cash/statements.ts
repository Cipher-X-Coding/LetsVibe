import { matching, normalize } from '../reports/breakdown.service.js';
import { dayNumber, isoDay } from '../reports/jalali.js';
import { occurrences, type Cheque, type Entry, type Move, type Worth } from './cash.service.js';

const round = (v: number) => Math.round(v * 100) / 100;
const BUYING: readonly (string | null)[] = ['purchase', 'expense', 'asset'];

/** What was bought from, paid to and is still owed between the business and each name it wrote down. */
export function parties(entries: Entry[], written: Cheque[], worth: Worth, today: number) {
  const found = new Map<string, {
    name: string; bought: number; paid: number; owed: number; chequesOut: number; chequesIn: number; bounced: number;
    moves: { date: string; title: string; amount: number }[];
  }>();
  const of = (written: string) => {
    const name = normalize(written);
    const key = matching(name);
    let party = found.get(key);
    if (!party) found.set(key, (party = { name, bought: 0, paid: 0, owed: 0, chequesOut: 0, chequesIn: 0, bounced: 0, moves: [] }));
    return party;
  };
  const note = (party: ReturnType<typeof of>, date: string, title: string, amount: number) => party.moves.push({ date, title, amount: round(amount) });

  for (const e of entries) {
    if (!e.party) continue;
    const party = of(e.party);
    for (const day of occurrences(e, today)) {
      const amount = worth(e.amount, e.currency);
      party.bought += amount;
      note(party, isoDay(day), `${e.due ? 'خرید نسیه' : 'خرید'}: ${e.title}`, amount);
      if (!e.due) party.paid += amount;
      else if (!e.paidOn) party.owed += amount;
      else {
        party.paid += amount;
        // A cheque written for it is told by the cheque itself.
        if (e.paidBy !== 'cheque') note(party, e.paidOn, `${e.paidBy === 'endorsed' ? 'پرداخت با چک مشتری' : 'پرداخت'}: ${e.title}`, amount);
      }
    }
  }
  for (const c of written) {
    const amount = worth(c.amount, c.currency);
    const number = c.number ? ` ${c.number}` : '';
    if (c.direction === 'out') {
      const party = of(c.party);
      const bought = BUYING.includes(c.kind);
      if (bought) party.bought += amount;
      note(party, c.issued, `چک${number} دادیم${c.status === 'bounced' ? ' (برگشت خورد)' : c.status === 'pending' ? ' (در جریان)' : ''}`, amount);
      // A cheque pays only once it clears.
      if (c.status === 'cleared') { if (bought) party.paid += amount; continue; }
      if (!bought) party.paid -= amount;
      if (c.status === 'pending') party.chequesOut += amount;
      else party.owed += amount;
      continue;
    }
    if (!c.kind) {
      const party = of(c.party);
      note(party, c.issued, `چک${number} گرفتیم${c.status === 'bounced' ? ' (برگشت خورد)' : c.status === 'pending' ? ' (در جریان)' : ''}`, amount);
      if (c.status === 'pending') party.chequesIn += amount;
      if (c.status === 'bounced') party.bounced += amount;
    }
    if (c.status === 'spent') {
      const party = of(c.spentTo!);
      note(party, c.statusOn!, `چک ${c.party} را دادیم`, amount);
      // Paying off something owed is told by that entry.
      if (BUYING.includes(c.spentKind)) { party.bought += amount; party.paid += amount; }
    }
  }
  return [...found.values()].map((p) => ({
    ...p, bought: round(p.bought), paid: round(p.paid), owed: round(p.owed), chequesOut: round(p.chequesOut),
    chequesIn: round(p.chequesIn), bounced: round(p.bounced), moves: p.moves.sort((a, b) => b.date.localeCompare(a.date)),
  })).sort((a, b) => b.owed + b.chequesOut - a.owed - a.chequesOut || b.bought - a.bought);
}

/**
 * What the business has and owes today. It is put together from what was recorded rather than kept in double
 * entry, so the owners' share is simply what is left over.
 */
export function balanceSheet({ entries, written, worth, today, moved, cash, gateways, inventory, vat, openings }: {
  entries: Entry[]; written: Cheque[]; worth: Worth; today: number; moved: Move[]; cash: number; gateways: number;
  inventory: number; vat: number; openings: { assets: number; loans: number };
}) {
  const add = <T>(list: T[], of: (v: T) => number) => list.reduce((n, v) => n + of(v), 0);
  const pending = (direction: 'in' | 'out') => written.filter((c) => c.direction === direction && c.status === 'pending');
  const equipment = openings.assets
    + add(entries.filter((e) => e.kind === 'asset'), (e) => (worth(e.amount, e.currency) - worth(e.vat, e.currency)) * occurrences(e, today).length)
    + add(written.filter((c) => c.status !== 'bounced' && (c.direction === 'out' ? c.kind === 'asset' : c.status === 'spent' && c.spentKind === 'asset')),
      (c) => worth(c.amount, c.currency) - (c.direction === 'out' ? worth(c.vat, c.currency) : 0));
  const loans = openings.loans
    + add(moved.filter((m) => m.flow === 'loan'), (m) => m.amount)
    - add(moved.filter((m) => m.flow === 'repayment'), (m) => m.amount)
    - add(written.filter((c) => c.status === 'spent' && c.spentKind === 'repayment'), (c) => worth(c.amount, c.currency));
  const assets = [
    { label: 'موجودی نقد و بانک', amount: cash },
    { label: 'طلب از درگاه‌ها', amount: gateways },
    { label: 'چک‌های دریافتی در جریان', amount: add(pending('in').filter((c) => !c.kind), (c) => worth(c.amount, c.currency)) },
    { label: 'موجودی انبار به قیمت خرید', amount: inventory },
    { label: 'دارایی و تجهیزات', amount: equipment },
    { label: 'اعتبار مالیات ارزش افزوده', amount: Math.max(0, -vat) },
  ];
  const liabilities = [
    { label: 'بدهی نسیه', amount: add(entries.filter((e) => e.due && !e.paidOn && dayNumber(e.date) <= today), (e) => worth(e.amount, e.currency)) },
    {
      label: 'چک‌های پرداختی (در جریان و برگشتی)',
      // A cheque repaying a loan or paying tax is already within those balances.
      amount: add(written.filter((c) => c.direction === 'out' && (c.status === 'pending' || c.status === 'bounced')
        && (BUYING.includes(c.kind) || c.kind === 'settlement')), (c) => worth(c.amount, c.currency)),
    },
    { label: 'مالیات ارزش افزودهٔ پرداخت‌نشده', amount: Math.max(0, vat) },
    { label: 'ماندهٔ وام', amount: Math.max(0, loans) },
  ];
  const totalAssets = add(assets, (l) => l.amount);
  const totalLiabilities = add(liabilities, (l) => l.amount);
  return {
    assets: assets.map((l) => ({ ...l, amount: round(l.amount) })),
    liabilities: liabilities.map((l) => ({ ...l, amount: round(l.amount) })),
    totalAssets: round(totalAssets), totalLiabilities: round(totalLiabilities), equity: round(totalAssets - totalLiabilities),
    openings,
  };
}

/** What each gateway should have paid in each month against what was written down as arrived. */
export function reconcile(
  spans: { from: number; to: number }[], moved: Move[],
  deposits: { id: string; gateway: string; date: string; amount: number }[], seen: string[],
) {
  const names = new Map([...deposits.map((d) => d.gateway), ...seen].map((n) => [matching(normalize(n)), n]));
  const gateways = [...names].map(([key, name]) => {
    const months = spans.map((span) => {
      const within = (day: number) => day >= span.from && day <= span.to;
      const expected = moved.filter((m) => m.gateway && matching(m.gateway) === key && within(m.day)).reduce((n, m) => n + m.amount, 0);
      const actual = deposits.filter((d) => matching(normalize(d.gateway)) === key && within(dayNumber(d.date))).reduce((n, d) => n + d.amount, 0);
      return { from: isoDay(span.from), expected: round(expected), actual: round(actual), difference: round(actual - expected) };
    });
    return { name, months };
  }).filter((g) => g.months.some((m) => m.expected || m.actual));
  return { gateways, names: [...names.values()], deposits: [...deposits].reverse() };
}
