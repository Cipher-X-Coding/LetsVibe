// Isolated local performance check: synthetic data in a throwaway PostgreSQL.
// It never connects to a configured production database or changes repository data.
// Usage: BENCH_COUNT=100000 npm run benchmark:local
import { performance } from 'node:perf_hooks';
import { testDb } from '../apps/api/dist/test/helpers.js';
import { users, workspaces, stores } from '../apps/api/dist/src/db/schema.js';
import { ReportService } from '../apps/api/dist/src/reports/report.service.js';
import { DashboardService } from '../apps/api/dist/src/reports/dashboard.service.js';
import { BreakdownService } from '../apps/api/dist/src/reports/breakdown.service.js';
import { ExportService } from '../apps/api/dist/src/reports/export.service.js';
import { toCsv } from '../apps/api/dist/src/reports/files.js';
import { SearchService } from '../apps/api/dist/src/search/search.service.js';
import { parseQuery } from '../apps/api/dist/src/search/text.js';

const count = Number(process.env.BENCH_COUNT ?? 100000);
if (!Number.isInteger(count) || count < 1) throw new Error('BENCH_COUNT must be a positive integer');
const server = await testDb();
const db = server.db;
const query = { preset: 'year', compare: 'previous' };
const now = new Date('2026-12-31T12:00:00Z');
const mib = (n) => Math.round(n / 1048576);

async function timed(name, fn) {
  const start = performance.now();
  const before = process.memoryUsage();
  const value = await fn();
  const after = process.memoryUsage();
  const result = {
    name,
    ms: Math.round(performance.now() - start),
    heapDeltaMiB: mib(after.heapUsed - before.heapUsed),
    rssMiB: mib(after.rss),
  };
  if (Buffer.isBuffer(value)) result.bytes = value.length;
  console.log(JSON.stringify(result));
  return value;
}

try {
  const [user] = await db.insert(users).values({ name: 'benchmark', email: `bench-${Date.now()}@example.com` }).returning();
  const [workspace] = await db.insert(workspaces).values({ name: 'local benchmark', ownerId: user.id }).returning();
  const [first, second] = await db.insert(stores).values([
    { workspaceId: workspace.id, name: 'benchmark-a', url: 'bench-a', currency: 'IRT', timezone: 'Asia/Tehran', displayUnit: 'IRT' },
    { workspaceId: workspace.id, name: 'benchmark-b', url: 'bench-b', currency: 'IRT', timezone: 'Asia/Tehran', displayUnit: 'IRT' },
  ]).returning();
  const ids = [first.id, second.id];

  await timed('seed-orders', () => db.$client.query(`
    insert into orders (
      store_id, order_id, snapshot_at, number, status, currency, total, total_tax,
      shipping_total, shipping_tax, discount_total, fee_total, payment_method,
      shipping_method, province, city, customer_key, coupons, created_at, paid_at
    )
    select case when g % 2 = 0 then $1::uuid else $2::uuid end,
      g, 1, g::text, 'completed', 'IRT', 100000 + (g % 100) * 1000, 0,
      10000, 0, 0, 0, 'gateway-' || (g % 5), 'post', 'province', 'city', '',
      '[]'::jsonb,
      timestamp '2026-12-31 12:00:00+00' - ((g % 730) * interval '1 day'),
      timestamp '2026-12-31 12:00:00+00' - ((g % 730) * interval '1 day')
    from generate_series(1, $3::int) g
  `, [...ids, count]));
  await timed('seed-items', () => db.$client.query(`
    insert into order_items (
      store_id, order_id, item_id, product_id, variation_id, name, product_name,
      quantity, total, tax, categories, attributes, unit_cost
    )
    select o.store_id, o.order_id, o.order_id * 2 + j,
      ((o.order_id + j) % 1000) + 1, 0,
      'product-' || (((o.order_id + j) % 1000) + 1),
      'product-' || (((o.order_id + j) % 1000) + 1),
      1 + (j % 2), 100000 + j * 1000, 0, '[]'::jsonb, '[]'::jsonb, 50000
    from orders o cross join lateral generate_series(1, 2) j
    where o.store_id = any($1::uuid[])
  `, [ids]));
  await timed('seed-refunds', () => db.$client.query(`
    insert into refunds (store_id, order_id, refund_id, created_at, total, tax, shipping, items)
    select o.store_id, o.order_id, 1000000 + o.order_id, o.paid_at + interval '12 hours',
      10000, 0, 0, '[]'::jsonb
    from orders o where o.order_id % 20 = 0
  `));
  const counts = await db.$client.query(`select
    (select count(*)::int from orders) as orders,
    (select count(*)::int from order_items) as items,
    (select count(*)::int from refunds) as refunds`);
  console.log(JSON.stringify({ fixture: counts.rows[0], requestedOrders: count }));

  const reports = new ReportService(db);
  const dashboard = new DashboardService(db, reports);
  const breakdowns = new BreakdownService(db, reports);
  const search = new SearchService(db);
  const exports = new ExportService(db, reports, breakdowns);
  await timed('report-year', () => reports.report([first, second], query, now, 'IRT'));
  await timed('dashboard-changes-netSales', () => dashboard.changes(
    [first, second], query, 'netSales', now, 'IRT', { catalog: true, lookup: true, amounts: true },
  ));
  await timed('breakdown-product', () => breakdowns.breakdown([first, second], 'product', query, now, 'IRT'));
  await timed('search-product', () => search.search(
    [first], parseQuery('product-1'), { catalog: true, people: false, amounts: true }, 10, 'product',
  ));
  await timed('export-orders-csv', () => exports.orders([first, second], query,
    { owner: true, sections: ['overview'], hideAmounts: false }, now, 'IRT', toCsv));
  console.log('LOCAL_BENCHMARK_COMPLETE');
} catch (error) {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
} finally {
  await server.stop();
}
