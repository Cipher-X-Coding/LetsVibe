// End-to-end: a real WordPress + WooCommerce store syncing into the real API.
// Needs: WP_PATH (WooCommerce and the plugin active), wp-cli, and `npm run dev:db` running.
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
const queued = () => Number(php('echo Ravand_Queue::counts()["pending"];'));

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
    echo $o->get_id();`));
  const first = create('processing');
  const second = create('on-hold');

  await call('POST', 'auth/register', { name: 'مالک', email: `e2e${Date.now()}@example.com`, password: 'password123' });
  const workspace = (await call('GET', 'auth/me')).workspaces[0].id;
  const { code } = await call('POST', `workspaces/${workspace}/connect-codes`);
  php(`update_option("ravand_settings", ["pii" => true]); Ravand_Sync::connect("${base}", "${code}", "");`);
  console.log('diag', php(`echo wp_json_encode([
    "connected" => (bool) Ravand_Sync::connection(), "state" => Ravand_Sync::state(), "init" => did_action("action_scheduler_init"),
    "actions" => array_values(array_map(fn($a) => [$a->get_hook(), $a->get_group()], as_get_scheduled_actions(["per_page" => 20, "search" => "ravand"]))),
    "store" => get_class(ActionScheduler::store()), "queue" => Ravand_Queue::counts()]);`));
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
  const item = await one('select * from order_items where order_id = $1', first);
  assert.equal(Number(item.quantity), 2);
  assert.equal(item.categories[0].name, 'دسته');
  const store = await one('select * from stores where url = $1', wp('option', 'get', 'home').toLowerCase());
  assert.equal(store.import_total, 2);
  assert.equal(store.import_done, 2);
  step('connect and import history');

  php(`wc_get_order(${second})->update_status("completed");`);
  php(`wc_create_refund(["order_id" => ${first}, "amount" => "50000"]);`);
  flush();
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

  await stopApi();
  const third = create('processing');
  flush();
  assert.ok(queued() >= 1, 'the order waits while the server is down');
  await startApi();
  flush();
  assert.equal(queued(), 0);
  assert.ok(await order(third));
  step('outage loses nothing');

  php('update_option("ravand_settings", ["pii" => false]); Ravand_Sync::set_state(["notify" => true]);');
  flush();
  assert.equal((await one('select count(*)::int n from orders where customer is not null')).n, 0);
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
