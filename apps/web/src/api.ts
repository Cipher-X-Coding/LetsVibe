import type { Column } from '../../api/src/cash/lines';
import type { AdChannel } from '../../api/src/reports/channels';
import type { Channels } from './channels';
import type { Category, ChequeKind, EntryKind, Flow, Statement } from '../../api/src/cash/categories';
export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      // A removal sent while the app is closing still arrives.
      keepalive: method === 'DELETE',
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

export type Section = 'overview' | 'breakdown' | 'time' | 'export' | 'profit' | 'lookup';
export const SECTION_LABELS: Record<Section, string> = {
  overview: 'شاخص‌ها و روند',
  breakdown: 'تفکیک فروش',
  time: 'تحلیل زمانی',
  export: 'خروجی گزارش',
  profit: 'سود و قیمت خرید',
  lookup: 'سفارش و مشتری با نام و شماره (جست‌وجو و پیگیری)',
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
  id: string; name: string; url: string; currency: string; timezone: string; connected: boolean; piiEnabled: boolean;
  pending: number; importTotal: number; importDone: number; lastSyncAt: string | null; stockAt: string | null; orderCount: number;
}

export const currencyName = (code: string) => ({ IRT: 'تومان', IRR: 'ریال' })[code] ?? code;
export interface Metrics {
  netSales: number; total: number; orders: number; averageOrder: number; items: number;
  discount: number; refunds: number; tax: number; shipping: number;
}
export type ReportPoint = Metrics & { day: string; hour?: number };
export type ChangeMetric = keyof Metrics;
export interface DashboardChanges {
  metric: ChangeMetric;
  currency: string; shownCurrency: string;
  period: { from: string; to: string }; comparedPeriod: { from: string; to: string };
  drivers: {
    key: string; kind: 'store' | 'gateway' | 'product' | 'coupon'; name: string;
    store?: string; storeName?: string; current: number; previous: number; delta: number;
    ref?: { kind: 'gateway' | 'product' | 'coupon'; store: string; id: string };
    orders?: {
      store: string; id: string; entry: string; number: string; status: string; at: string;
      period: 'current' | 'previous'; kind: 'sale' | 'refund'; money?: Amount; ref: { kind: 'order'; store: string; id: string };
    }[];
  }[];
}

export interface NextAction {
  key: string; title: string; detail: string; to: string;
}
export type CategoryShareBasis = 'sales' | 'grossProfit' | 'netProfit';
export interface CategoryShare {
  userId?: string; personId?: string; basis: CategoryShareBasis; percent: number;
}
export interface CategorySharePerson {
  userId?: string; personId?: string; name: string;
  role: 'owner' | 'member' | 'invitee'; status?: 'joined' | 'pending';
}
export interface CategoryShareRow {
  storeId: string; storeName: string; currency: string; groupKey: string; groupName: string;
  userId: string | null; personId?: string; userName: string;
  role: 'owner' | 'member' | 'invitee'; status?: 'joined' | 'pending';
  basis: CategoryShareBasis; percent: number; baseAmount: number; amount: number;
}

export interface BucketItem {
  store: string; storeName: string; product: string; variation: string;
  productId: string; variationId: string; attributes: { name: string; value: string }[];
  quantity: number; orders: number; amount?: number;
}
export interface ReportItems { catalog: boolean; items: BucketItem[] }
export interface BucketOrder {
  store: string; product: string; customerName: string | null; at: string; timeZone: string;
}
export interface ReportOrders { catalog: boolean; orders: BucketOrder[]; }
export interface DisplayOrder {
  key: string; store: string; storeName: string; number: string; status: string;
  at: string; timeZone: string; customerName: string | null; products: string[];
  currency: string; amount?: number;
}
export interface DisplayOrders {
  orders: DisplayOrder[]; lookup: boolean; catalog: boolean; amounts: boolean;
}

export interface Report {
  unit: 'hour' | 'day' | 'week' | 'month' | 'year';
  currency: string; shownCurrency: string; currencies: string[];
  period: { from: string; to: string }; comparedPeriod: { from: string; to: string };
  totals: Metrics; previousTotals: Metrics; series: ReportPoint[]; previousSeries: ReportPoint[];
  stores: { id: string; name: string; totals: Metrics; previousTotals: Metrics }[];
  /** Present when the owner shows gateway groups on the dashboard. */
  /** The gateway groups the dashboard can be narrowed to. */
  channels?: string[];
  paymentGroups?: { key: string; name: string; quantity: number; previousQuantity: number; items: number; amount?: number; previousAmount?: number; share?: number }[];
  /** Per-person gateway-group allocations, present only when the viewer may see money. */
  memberShares?: CategoryShareRow[];
}

interface Money { currency: string; shownCurrency: string; currencies: string[] }
interface Period { from: string; to: string }

export type Dimension = 'product' | 'attribute' | 'category' | 'province' | 'city' | 'payment' | 'shipping' | 'coupon';
export interface BreakdownRow {
  key: string; name: string; ref?: SearchRef; amount: number; quantity: number; previousAmount: number; previousQuantity: number; share: number; sales?: number; items?: number; groups?: number[]; gateways?: { name: string; quantity: number; amount?: number }[][];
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

/** Money fields are left out for members who may not see amounts. */
export interface CustomerGroup {
  key: string; name: string; customers: number; share: number; again: number; medianDays: number | null;
  newCustomers: number; returningCustomers: number; sales?: number; salesPerCustomer?: number;
}
export interface RfmScores { recency: number; frequency: number; monetary: number; total: number }
export interface Customers extends Money {
  /** The gateway group the report is narrowed to, and all groups side by side. */
  group: string | null; groups: CustomerGroup[];
  period: Period; comparedPeriod: Period; since: string | null; total: number; bought: number[];
  current: CustomerSplit; previous: CustomerSplit;
  trend: { month: string; newCustomers: number; returningCustomers: number; newSales?: number; returningSales?: number }[];
  cohorts: { month: string; customers: number; returned: number[] }[];
  secondPurchase: { customers: number; medianDays: number | null; buckets: { upTo: number | null; customers: number; share: number }[] };
  segments: { key: string; name: string; rule: string; customers: number; share: number; sales?: number; daysSince: number }[];
  ltv: {
    customers: number; total?: number; average?: number; median?: number;
    top: { key: string; name: string; store: string; storeName: string; purchases: number; recency: number; frequency: number; ltv?: number; rfm: RfmScores }[];
  };
  rfm: {
    customers: number;
    average: { recency: number; frequency: number; monetary?: number };
    distribution: { recency: number[]; frequency: number[]; monetary?: number[] };
    bands: { key: string; name: string; min: number; max: number; customers: number; share: number }[];
  };
}
export interface Delayed {
  days: number; within: number; older: number; unused: string[];
  rows: { key: string; storeName: string; number: string; name: string; mobile: string; city: string; shipping: string; at: string; days: number; items: { name: string; quantity: number }[]; money?: { amount: number; currency: string } }[];
}
export interface ClearanceScenarioRow {
  discount: number; currency: string; sellableQuantity: number | null; price?: number;
  unitProfit?: number; revenue?: number; profit?: number; baselineProfit?: number; feePercent?: number;
}
export interface ClearanceScenario {
  discount: number; requestedQuantity: number | null; sellableQuantity: number;
  unknownQuantity: number; unknownCost: number; profits?: { currency: string; amount: number }[];
}
export interface Clearance {
  window: number; currency: string; missing: string[]; tied?: number; estimatedTied?: number; unknownCost: number; uncounted: number;
  scenario?: ClearanceScenario;
  rows: {
    key: string; storeName: string; product: string; variation: string; quantity: number | null; lastSale: string | null;
    price?: number; cost?: number; tied?: number; costSource?: 'stock' | 'order'; estimated?: boolean;
    discount?: { suggested: number | null; max: number }; partner?: { name: string; together: number };
    scenario?: ClearanceScenarioRow;
  }[];
}
export interface Alerts {
  alerts: { key: string; store: string; storeName: string; level: 'bad' | 'warn' | 'good'; title: string; detail: string; to: string }[];
}
export interface FirstProducts extends Money {
  days: number; fewest: number; customers: number; rate: number;
  products: { key: string; name: string; customers: number; returned: number; rate: number; medianDays: number | null; salesPerCustomer?: number }[];
}
export interface Troubled extends Money {
  withoutDetails: number;
  people: { key: string; name: string; mobile: string; email: string; returned: number; cancelled: number; kept: number; last: string; refunded?: number }[];
}

export interface Carts {
  within: number; silent: string[]; unnamed: string[]; anonymous: number;
  rows: {
    store: string; storeName: string; person: string; name: string; mobile: string; at: string;
    items: { name: string; quantity: number }[]; money?: Amount; followed?: { at: string; by: string; note: string };
  }[];
}

export interface Slipping extends Money {
  withoutDetails: number;
  people: {
    key: string; name: string; mobile: string; email: string; purchases: number; every: number; ago: number;
    last: string; items: string[]; sales?: number; store: string; person: string; followed?: { at: string; by: string };
    rfm?: { recency: number; frequency: number; monetary?: number; total?: number; band?: string };
  }[];
}
interface CustomerSide { customers: number; orders: number; sales?: number }
export interface CustomerSplit { new: CustomerSide; returning: CustomerSide; unknown: { orders: number; sales?: number } }
interface GatewayFigures { paid: number; failed: number; cancelled: number; waiting: number; lost?: number; rate: number | null; previousRate: number | null }
export interface GatewaySuccess extends Money {
  period: Period; comparedPeriod: Period; total: GatewayFigures; rows: (GatewayFigures & { name: string })[];
}
interface ReturnedFigures { name: string; sold: number; returned: number; rate: number }
export interface Returns {
  period: Period; total: Omit<ReturnedFigures, 'name'>; unattributed: number;
  products: (ReturnedFigures & { key: string; variations: ReturnedFigures[] })[];
  attributes: { name: string; values: ReturnedFigures[] }[];
}
export interface ProfitFigures {
  quantity: number; sales: number; costedSales: number; cost: number; fee: number; profit: number; margin: number;
  unknownQuantity: number; unknownSales: number; estimatedShare: number; zeroQuantity: number;
}
export interface Profit extends Money {
  period: Period; comparedPeriod: Period;
  /** Each day of the period. */
  series: { profit: number; costedSales: number; cost: number }[];
  /** The gateway group the report is narrowed to, and all groups side by side. */
  group: string | null; groups: (ProfitFigures & { key: string; name: string; previousProfit: number })[];
  current: ProfitFigures & { bareRefunds: number; feeAll: number }; previous: ProfitFigures & { bareRefunds: number; feeAll: number };
  /** `percent` is null when the stores added together charge differently. */
  gateways: (ProfitFigures & { key: string; name: string; percent: number | null; feeAll: number; previousProfit: number })[];
  products: (ProfitFigures & { key: string; name: string; previousProfit: number; variations: (ProfitFigures & { name: string })[] })[];
  memberShares?: CategoryShareRow[];
}
export interface Together {
  period: Period; orders: number; multiple: number; multipleShare: number;
  rows: { key: string; a: string; b: string; orders: number; ofA: number; ofB: number }[];
}

export type SearchKind = 'order' | 'customer' | 'product' | 'variation' | 'category' | 'coupon' | 'city' | 'province' | 'gateway' | 'shipping';
export interface Amount { amount: number; currency: string }
export interface SearchRef { kind: SearchKind; store: string; id: string }
export interface SearchHit extends SearchRef { title: string; subtitle: string; phone?: string; status?: string; date?: string; money?: Amount; count?: number }
export interface SearchResults { groups: { kind: SearchKind; total: number; guessed: boolean; hits: SearchHit[] }[] }
export interface SearchCard {
  kind: SearchKind; title: string; store: string;
  facts: ({ label: string } & { text?: string; count?: number; money?: Amount; date?: string; status?: string })[];
  lists: { title: string; rows: { title: string; subtitle?: string; phone?: string; status?: string; date?: string; money?: Amount; count?: number; ref?: SearchRef }[] }[];
}

export const ORDER_STATUSES: Record<string, string> = {
  pending: 'در انتظار پرداخت', processing: 'در حال انجام', 'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل‌شده', cancelled: 'لغوشده', failed: 'ناموفق', refunded: 'مستردشده',
};

export interface Followup {
  store: string; storeName: string; person: string; name: string; mobile: string; attempts: number; last: string; status: string;
  gateway: string; items: { name: string; quantity: number }[]; money?: Amount;
  followed?: { at: string; by: string; note: string }; bought?: { at: string; money?: Amount };
}
export type Source = 'order' | 'cart' | 'due' | 'slipping';
interface Outcome { people: number; bought: number; money?: Amount[] }
export interface Results extends Outcome {
  days: number; within: number; open: number;
  sources: (Outcome & { key: Source })[]; users: (Outcome & { key: string })[];
  wins: { store: string; storeName: string; person: string; name: string; mobile: string; source: Source; by: string; contacted: string; bought: string; money?: Amount }[];
}
export interface Restock {
  lead: number; cover: number;
  rows: {
    store: string; storeName: string; key: string; product: string; variation: string; quantity: number;
    sold: number; days: number; perDay: number; daysLeft: number; orderIn: number; suggested: number;
  }[];
}
export interface Delivery {
  id: string; store: string; storeName: string; key: string; productId: number; variationId: number; product: string; variation: string;
  at: string; date: string; received: number | null; before: number | null; manual: boolean; estimated: boolean; over: boolean;
  sold: number; percent: number | null; days: number; perDay: number;
  daysToFirst: number | null; daysToHalf: number | null; daysToMost: number | null; soldOut: boolean;
  quantity: number | null; daysLeft: number | null; speed: 'fast' | 'slow' | 'usual' | null;
}
export interface Deliveries { since: string | null; rows: Delivery[] }
export interface Followups {
  days: number; noContact: number; waiting: Followup[]; followed: Followup[];
  totals: { waiting: number; followed: number; bought: number; waitingMoney?: Amount[]; boughtMoney?: Amount[] };
}

export interface StockRow {
  store: string; storeName: string; key: string; product: string; variation: string; quantity: number | null;
  sold: number; perDay: number; daysLeft: number | null; state: 'out' | 'soon' | 'enough' | 'idle' | 'uncounted';
}
export interface Stock { window: number; updatedAt: string | null; missing: string[]; rows: StockRow[] }

export interface Cheque {
  id: string; direction: 'in' | 'out'; party: string; number: string; issued: string; due: string; amount: number;
  kind: ChequeKind | 'capital' | 'loan' | null; category: Category; cost: number | null;
  status: 'pending' | 'cleared' | 'bounced' | 'spent'; statusOn: string | null; spentTo: string | null; spentKind: ChequeKind | null;
  channel: string;
}
export interface CashReport {
  channels: Channels; since: string; currency: string; today: string; cash: number; received: number; collected: number; pending: number;
  waiting: { in: number; out: number; overdue: number };
  cheques: Cheque[];
  spent: { expenses: number; purchases: number; other: number; added: number };
  months: { from: string; incoming: number; outgoing: number; balance: number }[];
  gateways: { name: string; settles: boolean; received: number; pending: number; kept: number; next: { date: string; amount: number } | null }[];
  upcoming: { id: string; date: string; title: string; amount: number }[];
  entries: {
    id: string; title: string; kind: EntryKind; category: Category; monthly: boolean; date: string; until: string | null;
    party: string; due: string | null; paidOn: string | null; amount: number; channel: string; source: '' | AdChannel;
  }[];
  /** `from` is null when the period is all before the start date; the figures are then absent. */
  profit: {
    from: string | null; to: string | null; sales?: number; cost?: number; fee?: number; returned?: number;
    charged?: number; expenses?: number; net?: number; unknownSales?: number;
    chequeSales?: number; chequeCost?: number; chequeUnknown?: number;
  };
}
export type Cash = CashReport | { since: null; currency: string };

export interface Due { date: string; title: string; amount: number; days: number }
export interface BooksReport {
  channels: Channels;
  /** The whole business beside each gateway group; empty while there are no groups. */
  comparison: (Column & { id: string; name: string })[];
  since: string; currency: string; today: string;
  months: { from: string; to: string; statement: Statement; flow: { opening: number; closing: number; by: Record<Flow, number> } }[];
  dues: { receivable: Due[]; payable: Due[] };
  vat: { seasons: { year: number; season: number; base: number; output: number; input: number; net: number }[]; paid: number; owed: number };
  inventory: {
    value: number; pieces: number; estimatedValue: number; unknownPieces: number; uncounted: number;
    rows: { product: string; quantity: number; value: number; estimated: boolean }[];
  };
  parties: {
    name: string; bought: number; paid: number; owed: number; chequesOut: number; chequesIn: number; bounced: number;
    moves: { date: string; title: string; amount: number }[];
  }[];
  balanceSheet: {
    assets: { label: string; amount: number }[]; liabilities: { label: string; amount: number }[];
    totalAssets: number; totalLiabilities: number; equity: number; openings: { assets: number; loans: number };
  };
  reconciliation: {
    gateways: { name: string; months: { from: string; expected: number; actual: number; difference: number }[] }[];
    names: string[]; deposits: { id: string; gateway: string; date: string; amount: number }[];
  };
  ledger: { date: string; title: string; flow: Flow; category: Category | null; amount: number; balance: number }[];
}
export type Books = BooksReport | { since: null; currency: string };

export interface SourceReport {
  currency: string; shownCurrency: string; period: Period; comparedPeriod: Period; orders: number; known: number; unfiledAds?: number; adsNeedAll: boolean;
  addresses: { name: string; url: string }[];
  rows: {
    key: string; name: string; orders: number; previousOrders: number; share: number; sales?: number; previousSales?: number;
    profit?: number; unknownSales?: number; ad?: number;
    campaigns: { name: string; orders: number; sales?: number; profit?: number }[];
  }[];
}
