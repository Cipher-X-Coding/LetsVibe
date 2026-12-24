/** What an expense was for. A fixed list keeps the reports of different months comparable. */
export const CATEGORIES = {
  rent: 'اجاره', salary: 'حقوق و دستمزد', ads: 'تبلیغات', shipping: 'پیک و پست', packaging: 'بسته‌بندی',
  bills: 'قبض و اینترنت', tax: 'مالیات و عوارض', finance: 'سود وام و کارمزد بانکی', other: 'سایر',
  '': 'دسته‌بندی‌نشده',
} as const;
export type Category = keyof typeof CATEGORIES;

/** Money paid out or taken in by hand. Only `expense` counts against profit. */
export const ENTRY_KINDS = {
  expense: 'هزینه', purchase: 'خرید کالا', asset: 'خرید دارایی و تجهیزات', repayment: 'بازپرداخت وام',
  vat: 'پرداخت مالیات ارزش افزوده', draw: 'برداشت شخصی',
  capital: 'آوردهٔ سرمایه', loan: 'دریافت وام',
} as const;
export type EntryKind = keyof typeof ENTRY_KINDS;
export const INCOMING: readonly string[] = ['capital', 'loan'];

/** What a written cheque pays for; `settlement` pays off a purchase or expense already written down as owed. */
export const CHEQUE_KINDS = {
  purchase: 'خرید کالا', expense: 'هزینه', settlement: 'تسویهٔ نسیه', asset: 'خرید دارایی و تجهیزات',
  repayment: 'بازپرداخت وام', vat: 'پرداخت مالیات ارزش افزوده', draw: 'برداشت شخصی',
} as const;
export type ChequeKind = keyof typeof CHEQUE_KINDS;

/** Every way money reaches or leaves the cash, in the order the cash flow lists them. */
export const FLOWS = {
  gateway: 'واریز درگاه‌ها', sale: 'وصول چک فروش', capital: 'آوردهٔ سرمایه', loan: 'دریافت وام',
  purchase: 'خرید کالا', expense: 'هزینه‌ها', settlement: 'تسویهٔ نسیه', asset: 'خرید دارایی', repayment: 'بازپرداخت وام',
  vat: 'مالیات ارزش افزوده', draw: 'برداشت شخصی',
} as const;
export type Flow = keyof typeof FLOWS;
export const FLOWS_IN: readonly Flow[] = ['gateway', 'sale', 'capital', 'loan'];

/** The profit and loss figures of a span of days. */
export interface Statement {
  sales: number; cost: number; fee: number; returned: number; charged: number; expenses: number;
  chequeSales: number; chequeCost: number; chequeUnknown: number; net: number; unknownSales: number;
  byCategory: Partial<Record<Category, number>>;
  items: { date: string; title: string; amount: number; category: Category }[];
}

export const SEASONS = ['بهار', 'تابستان', 'پاییز', 'زمستان'];
