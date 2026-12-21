import type { Channel } from './types';

export interface FixedCost {
  id: string;
  label: string;
  amount: number; // تومان در ماه
}

export interface AdSpend {
  channel: string; // کانال فروش ما یا «سایر تبلیغات»
  label: string;
  amount: number; // تومان در ماه
}

export interface ExpenseState {
  fixed: FixedCost[];
  ads: AdSpend[];
}

const KEY = 'letsvibe.expenses.v1';

export const CHANNEL_ADS:explChannel[] = ['وب‌سایت موبایل', 'وب‌سایت دسکتاپ', 'اپلیکیشن', 'شبکه‌های اجتماعی'];
type explChannel = Channel;

export const DEFAULT_EXPENSES: ExpenseState = {
  fixed: [
    { id: 'rent', label: 'اجاره دفتر و انبار', amount: 45_000_000 },
    { id: 'salary', label: 'حقوق پرسنل', amount: 120_000_000 },
    { id: 'software', label: 'نرم‌افزار و اشتراک‌ها', amount: 8_500_000 },
    { id: 'misc', label: 'تعمیرات و متفرقه', amount: 12_000_000 },
  ],
  ads: [
    { channel: 'شبکه‌های اجتماعی', label: 'اینستاگرام و تبلیغات محیطی', amount: 65_000_000 },
    { channel: 'وب‌سایت موبایل', label: 'تبلیغات موبایلی و پیامک', amount: 18_000_000 },
    { channel: 'اپلیکیشن', label: 'تبلیغات درون‌برنامه‌ای', amount: 9_000_000 },
    { channel: 'وب‌سایت دسکتاپ', label: 'بنر و رپورتاژ', amount: 6_000_000 },
    { channel: 'سایر تبلیغات', label: 'سایر کانال‌های تبلیغاتی', amount: 4_000_000 },
  ],
};

export function loadExpenses(): ExpenseState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_EXPENSES);
    const v = JSON.parse(raw) as ExpenseState;
    if (!Array.isArray(v.fixed) || !Array.isArray(v.ads)) return structuredClone(DEFAULT_EXPENSES);
    return v;
  } catch {
    return structuredClone(DEFAULT_EXPENSES);
  }
}

export function saveExpenses(state: ExpenseState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

export function resetExpenses(): ExpenseState {
  const fresh = structuredClone(DEFAULT_EXPENSES);
  saveExpenses(fresh);
  return fresh;
}

export const monthlyFixedTotal = (s: ExpenseState) => s.fixed.reduce((sum, f) => sum + f.amount, 0);
export const monthlyAdTotal = (s: ExpenseState) => s.ads.reduce((sum, a) => sum + a.amount, 0);
export const adForChannel = (s: ExpenseState, channel: string) =>
  s.ads.filter((a) => a.channel === channel).reduce((sum, a) => sum + a.amount, 0);

/** تبدیل هزینه ماهانه به پوشش دوره انتخاب‌شده */
export const prorate = (monthly: number, days: number) => Math.round(monthly * (days / 30));
