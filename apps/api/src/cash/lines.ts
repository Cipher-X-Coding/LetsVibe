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
