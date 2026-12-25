/** The optional parts of the dashboard. Filters and export controls stay available. */
export const DASHBOARD_WIDGETS = [
  'netSales', 'total', 'orders', 'averageOrder', 'items', 'discount', 'refunds', 'tax', 'shipping',
  'chart', 'paymentGroups', 'memberShares', 'warnings', 'goals', 'nextAction', 'changes', 'stores', 'freshness',
] as const;
export type DashboardWidget = (typeof DASHBOARD_WIDGETS)[number];

export const DEFAULT_DASHBOARD_WIDGETS: readonly DashboardWidget[] = DASHBOARD_WIDGETS;

export const DASHBOARD_WIDGET_LABELS: Record<DashboardWidget, string> = {
  netSales: 'فروش خالص کالا',
  total: 'کل مبلغ دریافتی',
  orders: 'تعداد سفارش',
  averageOrder: 'میانگین سبد',
  items: 'تعداد اقلام',
  discount: 'تخفیف',
  refunds: 'مرجوعی',
  tax: 'مالیات',
  shipping: 'هزینهٔ ارسال',
  chart: 'نمودار روند',
  paymentGroups: 'تفکیک دستهٔ درگاه',
  memberShares: 'سهم افراد از دسته‌ها',
  warnings: 'هشدارها',
  goals: 'هدف‌های ماهانه',
  nextAction: 'قدم بعدی',
  changes: 'علت تغییر',
  stores: 'سهم فروشگاه‌ها',
  freshness: 'وضعیت آخرین دریافت',
};

export interface DashboardWidgetSelection {
  widgets: readonly string[];
}

/** A missing row means the original, fully populated dashboard. */
export function selectedDashboardWidgets(selection?: DashboardWidgetSelection | null): DashboardWidget[] {
  if (!selection) return [...DEFAULT_DASHBOARD_WIDGETS];
  return DASHBOARD_WIDGETS.filter((widget) => selection.widgets.includes(widget));
}

/** The combined view is deliberately conservative: a widget must be wanted everywhere. */
export function commonDashboardWidgets(
  selections: readonly (DashboardWidgetSelection | null | undefined)[],
): DashboardWidget[] {
  if (!selections.length) return [...DEFAULT_DASHBOARD_WIDGETS];
  const selected = selections.map((selection) => selectedDashboardWidgets(selection));
  return DASHBOARD_WIDGETS.filter((widget) => selected.every((widgets) => widgets.includes(widget)));
}
