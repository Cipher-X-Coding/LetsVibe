export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { 'x-ravand': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('ارتباط با سرور برقرار نشد', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.message ?? 'خطایی رخ داد', res.status);
  return data as T;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type Section = 'overview' | 'breakdown' | 'time' | 'export';
export const SECTION_LABELS: Record<Section, string> = {
  overview: 'شاخص‌ها و روند',
  breakdown: 'تفکیک فروش',
  time: 'تحلیل زمانی',
  export: 'خروجی گزارش',
};
export interface Workspace { id: string; name: string; role: 'owner' | 'member'; sections: Section[]; hideAmounts: boolean }
export interface Me {
  authDisabled: boolean;
  isAdmin: boolean;
  sms: boolean;
  user: { id: string; name: string; email: string | null; mobile: string | null };
  workspaces: Workspace[];
}
export interface Store {
  id: string; name: string; url: string; currency: string; connected: boolean; piiEnabled: boolean;
  pending: number; importTotal: number; importDone: number; lastSyncAt: string | null; orderCount: number;
}

export const currencyName = (code: string) => ({ IRT: 'تومان', IRR: 'ریال' })[code] ?? code;
export interface Metrics {
  netSales: number; total: number; orders: number; averageOrder: number; items: number;
  discount: number; refunds: number; tax: number; shipping: number;
}
export type ReportPoint = Metrics & { day: string; hour?: number };
export interface Report {
  unit: 'hour' | 'day' | 'week' | 'month' | 'year';
  currency: string; shownCurrency: string; currencies: string[];
  period: { from: string; to: string }; comparedPeriod: { from: string; to: string };
  totals: Metrics; previousTotals: Metrics; series: ReportPoint[]; previousSeries: ReportPoint[];
  stores: { id: string; name: string; totals: Metrics; previousTotals: Metrics }[];
  /** Present when the owner shows gateway groups on the dashboard. */
  paymentGroups?: { key: string; name: string; quantity: number; previousQuantity: number; items: number; amount?: number; previousAmount?: number; share?: number }[];
}

interface Money { currency: string; shownCurrency: string; currencies: string[] }
interface Period { from: string; to: string }

export type Dimension = 'product' | 'attribute' | 'category' | 'province' | 'city' | 'payment' | 'shipping' | 'coupon';
export interface BreakdownRow {
  key: string; name: string; amount: number; quantity: number; previousAmount: number; previousQuantity: number; share: number; sales?: number; items?: number; groups?: number[]; gateways?: { name: string; quantity: number; amount?: number }[][];
  children?: BreakdownRow[];
}
export interface Breakdown extends Money {
  by: Dimension; period: Period; comparedPeriod: Period; rows: BreakdownRow[]; groups: string[]; unallocatedRefunds: number;
}
export interface Heatmap extends Money { period: Period; cells: { orders: number; sales: number }[][] }

interface Figures { netSales: number; orders: number; days: number; daily: number }
export interface Occasion {
  id?: string; key: string; year?: number; name: string; lunar: boolean; corrected: boolean;
  from: string; to: string; days: number; elapsed: number; running: boolean;
  current: Figures | null; lastYear: (Figures & Period) | null; before: Figures | null;
}
export interface Occasions extends Money { occasions: Occasion[] }
