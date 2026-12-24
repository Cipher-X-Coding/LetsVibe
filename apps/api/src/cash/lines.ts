import { CATEGORIES, type Category, type Statement } from './categories.js';

export interface Line { label: string; of: (s: Statement) => number; strong?: boolean; category?: Category }

/** The profit and loss statement, top to bottom; costs are negative, so each total is the sum above it. */
export function statementLines(statements: Statement[]): Line[] {
  const used = (Object.keys(CATEGORIES) as Category[]).filter((c) => statements.some((s) => s.byCategory[c]));
  const revenue = (s: Statement) => s.sales + s.chequeSales + s.charged - s.returned;
  const gross = (s: Statement) => revenue(s) - s.cost - s.chequeCost;
  return [
    { label: 'فروش کالا در سایت', of: (s) => s.sales },
    { label: 'فروش چکی خارج از سایت', of: (s) => s.chequeSales },
    { label: 'دریافتی بابت ارسال و خدمات', of: (s) => s.charged },
    { label: 'مرجوعی بدون نام کالا', of: (s) => -s.returned },
    { label: 'درآمد خالص', of: revenue, strong: true },
    { label: 'بهای کالای فروخته‌شده', of: (s) => -(s.cost + s.chequeCost) },
    { label: 'سود ناخالص', of: gross, strong: true },
    { label: 'کارمزد و مالیات درگاه‌ها', of: (s) => -s.fee },
    ...used.map((category): Line => ({ label: CATEGORIES[category], of: (s) => -(s.byCategory[category] ?? 0), category })),
    { label: 'سود خالص', of: (s) => s.net, strong: true },
  ];
}

export interface Column {
  statement: Statement; incoming: number; outgoing: number;
  sheet: { assets: { label: string; amount: number }[]; liabilities: { label: string; amount: number }[]; totalAssets: number; totalLiabilities: number; equity: number };
}

/** The whole business beside its gateway groups: profit, money moved, then what is owned and owed today. */
export function comparisonLines(columns: Column[]) {
  const row = (label: string, of: (c: Column) => number, strong = false, section = '') => ({ label, strong, section, values: columns.map(of) });
  const sheet = (side: 'assets' | 'liabilities') => (columns[0]?.sheet[side] ?? [])
    .map((l, i) => row(l.label, (c) => c.sheet[side][i]!.amount))
    .filter((l) => l.values.some(Boolean));
  return [
    ...statementLines(columns.map((c) => c.statement)).map((l, i) => row(l.label, (c) => l.of(c.statement), l.strong, i ? '' : 'سود و زیان دوره')),
    row('دریافتی', (c) => c.incoming, false, 'پول جابه‌جاشده در دوره'),
    row('پرداختی', (c) => c.outgoing),
    row('خالص', (c) => c.incoming - c.outgoing, true),
    ...sheet('assets').map((l, i) => (i ? l : { ...l, section: 'دارایی‌ها، امروز' })),
    row('جمع دارایی‌ها', (c) => c.sheet.totalAssets, true),
    ...sheet('liabilities').map((l, i) => (i ? l : { ...l, section: 'بدهی‌ها، امروز' })),
    row('جمع بدهی‌ها', (c) => c.sheet.totalLiabilities, true),
    row('خالص دارایی', (c) => c.sheet.equity, true),
  ];
}
