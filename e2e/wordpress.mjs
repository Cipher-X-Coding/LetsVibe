// End-to-end: a real WordPress + WooCommerce store syncing into the real API.
// Needs: WP_PATH (WooCommerce and the plugin active), wp-cli, and `npm run dev:db` running.
// Set WP_CRON_URL to the site's wp-cron.php to exercise the real HTTP WP-Cron path.
// Without it, the fallback only runs the hook through WP-CLI; physical server-cron and
// device checks still belong to the staging checklist in docs/VALIDATION.md.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const pg = require('pg');
const base = 'http://127.0.0.1:3001';

const wp = (...args) => execFileSync('wp', [`--path=${process.env.WP_PATH}`, ...args], { encoding: 'utf8' }).trim();
const php = (code) => wp('eval', code);
const step = (name) => console.log(`\n✔ ${name}`);
const flush = () => php('Ravand_Sync::set_state(["retry_after" => 0]); Ravand_Sync::flush();');
// Make the native event due, then use the same wp-cron.php endpoint as a website visit.
// WP-CLI's `cron event run` is only a fallback: it does not execute the HTTP cron script.
const cronFlush = async () => {
  php('delete_transient("doing_cron"); wp_clear_scheduled_hook("ravand_cron"); wp_schedule_event(time() - 1, "ravand_minute", "ravand_cron");');
  if (process.env.WP_CRON_URL) {
    const response = await fetch(process.env.WP_CRON_URL);
    assert.ok(response.ok, `WP-Cron HTTP response: ${response.status}`);
  } else {
    console.warn('WP_CRON_URL is not set; using the WP-CLI hook runner, not full HTTP WP-Cron.');
    wp('cron', 'event', 'run', 'ravand_cron', '--due-now');
  }
};
const retryFlush = async () => {
  php('delete_transient("doing_cron"); wp_clear_scheduled_hook("ravand_retry"); wp_schedule_single_event(time() - 1, "ravand_retry");');
  if (process.env.WP_CRON_URL) {
    const response = await fetch(process.env.WP_CRON_URL);
    assert.ok(response.ok, `WP-Cron HTTP response: ${response.status}`);
  } else {
    console.warn('WP_CRON_URL is not set; using the WP-CLI hook runner, not full HTTP WP-Cron.');
    wp('cron', 'event', 'run', 'ravand_retry', '--due-now');
  }
};
const queued = () => Number(php('echo Ravand_Queue::counts()["pending"];'));
const cronRuns = () => Number(php('echo (int) (Ravand_Sync::state()["cron_runs"] ?? 0);'));

let api;
async function startApi() {
  api = spawn('node', ['apps/api/dist/src/main.js'], { stdio: 'inherit' });
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('API did not start');
}
async function stopApi() {
  const gone = new Promise((r) => api.once('exit', r));
  api.kill();
  await gone;
}

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${base}/api/${path}`, {
    method, headers: { 'x-ravand': '1', 'content-type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  assert.ok(res.ok, `${path}: ${res.status}`);
  return res.json();
}

await startApi();
const db = new pg.Client('postgres://ravand:ravand@127.0.0.1:5433/ravand');
await db.connect();
const one = async (sql, ...params) => (await db.query(sql, params)).rows[0];
const order = (id) => one('select * from orders where order_id = $1', id);

try {
  // Two orders exist before the store is connected.
  const create = (status) => Number(php(`
    $p = new WC_Product_Simple(); $p->set_name("کالای آزمایشی"); $p->set_regular_price("150000");
    $term = term_exists("دسته", "product_cat") ?: wp_insert_term("دسته", "product_cat");
    $p->set_category_ids([(int) $term["term_id"]]); $p->save();
    $o = wc_create_order(); $o->add_product($p, 2);
    $o->set_address(["first_name"=>"مشتری","last_name"=>"آزمون","phone"=>"09120000000","email"=>"c@example.com",
      "address_1"=>"خیابان یک","city"=>"تهران","state"=>"THR","country"=>"IR"], "billing");
    $fee = new WC_Order_Item_Fee(); $fee->set_name("بسته‌بندی"); $fee->set_total("5000"); $o->add_item($fee);
    $o->set_payment_method_title("درگاه آزمایشی"); $o->calculate_totals(false); $o->update_status("${status}");
    foreach (["source_type"=>"utm","utm_source"=>"instagram","utm_medium"=>"social","utm_campaign"=>"yalda"] as $k => $v) { $o->update_meta_data("_wc_order_attribution_" . $k, $v); }
    $o->save();
    echo $o->get_id();`));
  const first = create('processing');
  const second = create('on-hold');

  await call('POST', 'auth/register', { name: 'مالک', email: `e2e${Date.now()}@example.com`, password: 'password123' });
  const workspace = (await call('GET', 'auth/me')).workspaces[0].id;
  const { code } = await call('POST', `workspaces/${workspace}/connect-codes`);
  php(`update_option("ravand_settings", ["pii" => true]); Ravand_Sync::connect("${base}", "${code}", "");`);
  wp('action-scheduler', 'run', '--hooks=ravand_import,ravand_flush');
  wp('action-scheduler', 'run', '--hooks=ravand_import,ravand_flush');
  let row = await order(first);
  assert.ok(row, 'history was imported');
  assert.equal(Number(row.total), 305000);
  assert.equal(Number(row.fee_total), 5000);
  assert.equal(row.status, 'processing');
  assert.equal(row.city, 'تهران');
  assert.ok(row.province && row.province !== 'THR', `province name, got ${row.province}`);
  assert.equal(row.customer.mobile, '09120000000');
  assert.ok(row.paid_at);
  assert.deepEqual(row.source, { type: 'utm', name: 'instagram', medium: 'social', campaign: 'yalda' });
  const item = await one('select * from order_items where order_id = $1', first);
  assert.equal(Number(item.quantity), 2);
  assert.equal(item.categories[0].name, 'دسته');
  assert.equal(item.product_name, 'کالای آزمایشی');
  const store = await one('select * from stores where url = $1', wp('option', 'get', 'home').toLowerCase());
  assert.equal(store.import_total, 2);
  assert.equal(store.import_done, 2);
  assert.equal(Number(php('echo (int) (bool) wp_next_scheduled("ravand_cron");')), 1, 'native WP-Cron safety net is scheduled');
  step('connect and import history');

  const screen = () => php('ob_start(); Ravand_Admin::render(); echo ob_get_clean();');
  assert.match(screen(), /class="rv-badge on"/);
  assert.match(screen(), /data-confirm=/);
  assert.match(screen(), /<select name="range"/);
  step('settings screen renders');

  php(`wc_get_order(${second})->update_status("completed");`);
  php(`wc_create_refund(["order_id" => ${first}, "amount" => "50000"]);`);
  const beforeCron = cronRuns();
  await cronFlush();
  assert.equal(cronRuns(), beforeCron + 1, process.env.WP_CRON_URL
    ? 'the HTTP WP-Cron request invoked ravand_cron'
    : 'the WP-CLI fallback invoked ravand_cron');
  assert.equal((await order(second)).status, 'completed');
  assert.equal(Number((await one('select total from refunds where order_id = $1', first)).total), 50000);
  step('status change and refund');

  php(`wc_get_order(${second})->delete(false);`);
  flush();
  assert.equal((await order(second)).deleted, true);
  php(`wc_get_order(${second})->untrash();`);
  flush();
  assert.equal((await order(second)).deleted, false);
  php(`wc_get_order(${second})->delete(true);`);
  flush();
  assert.equal((await order(second)).deleted, true);
  step('trash, restore and delete');

  const varied = Number(php(`
    $a = new WC_Product_Attribute(); $a->set_name("رنگ"); $a->set_options(["مشکی","قرمز"]); $a->set_variation(true);
    $p = new WC_Product_Variable(); $p->set_name("کیف"); $p->set_attributes([$a]); $p->save();
    $v = new WC_Product_Variation(); $v->set_parent_id($p->get_id()); $v->set_attributes([sanitize_title("رنگ") => "قرمز"]);
    $v->set_regular_price("90000"); $v->save();
    $o = wc_create_order(); $o->add_product($v, 1); $o->calculate_totals(false); $o->update_status("processing");
    echo $o->get_id();`));
  flush();
  assert.deepEqual((await one('select attributes from order_items where order_id = $1', varied)).attributes, [{ name: 'رنگ', value: 'قرمز' }]);
  step('a variation arrives with its options');

  const encoded = Number(php(`
    $a = new WC_Product_Attribute(); $a->set_name("رنگ"); $a->set_options(["قهوه-ای"]); $a->set_variation(true);
    $p = new WC_Product_Variable(); $p->set_name("کیف قهوه‌ای"); $p->set_attributes([$a]); $p->save();
    $v = new WC_Product_Variation(); $v->set_parent_id($p->get_id()); $v->set_attributes([sanitize_title("رنگ") => sanitize_title("قهوه-ای")]);
    $v->set_regular_price("90000"); $v->save();
    $o = wc_create_order(); $o->add_product($v, 1); $o->calculate_totals(false); $o->update_status("processing");
    echo $o->get_id();`));
  flush();
  assert.deepEqual((await one('select attributes from order_items where order_id = $1', encoded)).attributes, [{ name: 'رنگ', value: 'قهوه-ای' }]);
  step('URL-encoded Persian variation values are decoded');

  // Cost is read from the variation's own meta, in the order of the keys; no cost is not a cost of zero.
  const costed = Number(php(`
    $make = function (array $meta) { $p = new WC_Product_Simple(); $p->set_name("قیمت خرید"); $p->set_regular_price("100000"); $p->save();
      foreach ($meta as $k => $v) { update_post_meta($p->get_id(), $k, $v); } return wc_get_product($p->get_id()); };
    $parent = new WC_Product_Variable(); $parent->set_name("با قیمت خرید"); $parent->save(); update_post_meta($parent->get_id(), "_cost", "999");
    $v = new WC_Product_Variation(); $v->set_parent_id($parent->get_id()); $v->set_regular_price("100000"); $v->save();
    $bare = new WC_Product_Variation(); $bare->set_parent_id($parent->get_id()); $bare->set_regular_price("100000"); $bare->save();
    update_post_meta($v->get_id(), "_variation_cost", "40000");
    $o = wc_create_order();
    foreach ([$make(["_cost" => "70000", "_cogs_value" => "1"]), wc_get_product($v->get_id()), $make(["_cogs_value" => "30000"]),
      $make(["_cost" => "0"]), wc_get_product($bare->get_id()), $make(["_cost" => ""])] as $p) { $o->add_product($p, 1); }
    $o->calculate_totals(false); $o->update_status("processing"); echo $o->get_id();`));
  flush();
  const costs = (await db.query('select unit_cost from order_items where order_id = $1 order by item_id', [costed])).rows;
  assert.deepEqual(costs.map((r) => (r.unit_cost === null ? null : Number(r.unit_cost))), [70000, 40000, 30000, 0, null, null]);
  step('purchase costs are read per variation, unknown stays unknown');

  // A product, a variation counted on its own, and variations sharing their product's stock.
  const [simple, shared, own] = php(`
    $p = new WC_Product_Simple(); $p->set_name("موجودی ساده"); $p->set_manage_stock(true); $p->set_stock_quantity(7); $p->update_meta_data("_cost", "1500"); $p->save();
    $parent = new WC_Product_Variable(); $parent->set_name("موجودی مشترک"); $parent->set_manage_stock(true); $parent->set_stock_quantity(12); $parent->save();
    $v = new WC_Product_Variation(); $v->set_parent_id($parent->get_id()); $v->set_regular_price("1"); $v->save();
    $mine = new WC_Product_Variation(); $mine->set_parent_id($parent->get_id()); $mine->set_regular_price("1"); $mine->set_manage_stock(true); $mine->set_stock_quantity(3); $mine->save();
    echo $p->get_id() . "," . $parent->get_id() . "," . $mine->get_id();`).split(',').map(Number);
  php('Ravand_Stock::start();');
  const stocked = async (product) => (await db.query('select variation_id, quantity from stock where product_id = $1 order by variation_id', [product]))
    .rows.map((r) => [Number(r.variation_id), Number(r.quantity)]);
  assert.deepEqual(await stocked(simple), [[0, 7]]);
  assert.deepEqual(await stocked(shared), [[0, 12], [own, 3]]);
  const bought = (await db.query('select cost from stock where product_id = $1', [simple])).rows;
  assert.equal(Number(bought[0].cost), 1500);
  php(`wp_delete_post(${simple}, true); Ravand_Stock::start();`);
  assert.deepEqual(await stocked(simple), []);
  step('stock arrives, and what is gone is removed');

  // HTTP WP-Cron also runs due Action Scheduler jobs. If an earlier stock
  // picture treated these new products as arrivals, remove only this fixture's
  // earlier rows so this assertion measures the explicit 3 -> 10 restock.
  await db.query('delete from arrivals where store_id = $1 and product_id = $2 and variation_id = $3', [store.id, shared, own]);
  php(`wc_update_product_stock(${own}, 10); Ravand_Stock::start();`);
  const arrived = (await db.query('select received, before from arrivals where product_id = $1 and variation_id = $2', [shared, own])).rows;
  assert.deepEqual(arrived.map((r) => [Number(r.received), Number(r.before)]), [[7, 3]]);
  step('goods coming in are noticed');

  // A signed-in customer leaves something in the cart.
  const shopper = Number(php(`
    $u = wp_create_user("09350000000", "password-123", "s${Date.now()}@example.com");
    update_user_meta($u, "billing_phone", "09350000000"); echo $u;`));
  // The user is given to wp-cli so that the session is theirs from the start, as on the site.
  wp(`--user=${shopper}`, 'eval', `
    wc_load_cart();
    $p = new WC_Product_Simple(); $p->set_name("سبد رهاشده"); $p->set_regular_price("40000"); $p->save();
    WC()->cart->add_to_cart($p->get_id(), 3); WC()->cart->calculate_totals(); WC()->cart->set_session(); WC()->session->save_data();`);
  php('Ravand_Cart::send();');
  const cart = await one('select * from carts');
  assert.ok(cart, 'the cart arrived');
  assert.equal(cart.phone, '09350000000');
  assert.equal(Number(cart.total), 120000);
  assert.deepEqual(cart.items, [{ name: 'سبد رهاشده', quantity: 3 }]);
  step('an unfinished cart arrives with its owner');

  // This order reaches the server before the outage, so its id is known for reconciliation.
  const fourth = create('processing');
  flush();
  assert.ok(await order(fourth));
  await stopApi();
  const third = create('processing');
  php(`wc_get_order(${fourth})->delete(true);`);
  flush();
  assert.ok(queued() >= 1, 'the order waits while the server is down');
  assert.ok(Number(php('echo (int) (bool) wp_next_scheduled("ravand_retry");')), 'a failed sync schedules a native retry');
  await startApi();
  // The outage starts exponential backoff. Move only that clock forward in this
  // deterministic test; the queued rows and reconciliation run through the one-off retry.
  php('Ravand_Sync::set_state(["retry_after" => time() - 1]);');
  await retryFlush();
  assert.equal(queued(), 0);
  assert.ok(await order(third));
  assert.equal((await order(fourth)).deleted, true, 'an order deleted during the outage is tombstoned');
  step('outage loses nothing, and deleted orders are reconciled through WP-Cron');

  php('update_option("ravand_settings", ["pii" => false]); Ravand_Sync::set_state(["notify" => true]);');
  flush();
  assert.equal((await one('select count(*)::int n from orders where customer is not null')).n, 0);
  assert.equal((await one('select count(*)::int n from carts')).n, 0);
  php('Ravand_Cart::send();');
  assert.equal((await one('select count(*)::int n from carts')).n, 0);
  step('turning customer details off erases them');

  const page = php('wp_set_current_user(1); Ravand_Admin::render();');
  assert.match(page, /قطع اتصال/);
  assert.equal(queued(), 0);
  step('settings screen renders');
  console.log('\nAll end-to-end checks passed.');
} finally {
  await db.end();
  await stopApi();
}
