<?php
/** Focused regression tests for transient queue retry scheduling; no database is needed. */
define('ABSPATH', __DIR__);
define('MINUTE_IN_SECONDS', 60);
define('HOUR_IN_SECONDS', 3600);

$options = array(
    'ravand_connection' => array('server' => 'https://example.test', 'store_id' => 'store', 'secret' => 'secret'),
    'ravand_state' => array(),
);
$events = array();
$hooks = array();
$as_events = array();
$as_initialized = 0;

function get_option($key, $default = false) { global $options; return $options[$key] ?? $default; }
function update_option($key, $value, $autoload = null) { global $options; $options[$key] = $value; return true; }
function add_filter($hook, $callback, $priority = 10, $args = 1) {}
function add_action($hook, $callback, $priority = 10, $args = 1) { global $hooks; $hooks[$hook][] = $callback; }
function did_action($hook) { global $as_initialized; return 'action_scheduler_init' === $hook ? $as_initialized : 0; }
function wp_next_scheduled($hook, $args = array()) {
    global $events;
    foreach ($events as $event) if ($event['hook'] === $hook) return $event['at'];
    return false;
}
function wp_schedule_event($at, $recurrence, $hook, $args = array()) {
    global $events; $events[] = array('at' => $at, 'hook' => $hook); return true;
}
function wp_schedule_single_event($at, $hook, $args = array()) {
    global $events; $events[] = array('at' => $at, 'hook' => $hook); return true;
}
function as_has_scheduled_action($hook, $args = array(), $group = '') { return false; }
function as_schedule_recurring_action($at, $interval, $hook, $args = array(), $group = '') {
    global $as_events; $as_events[] = array('at' => $at, 'hook' => $hook); return count($as_events);
}
function wc_get_logger() { return new class { public function warning($message, $context = array()) {} }; }
class Ravand_Queue { public static function maybe_install() {} }

require __DIR__ . '/../includes/class-ravand-sync.php';

function check_retry($condition, $message) {
    if (!$condition) throw new RuntimeException($message);
}

Ravand_Sync::register();
check_retry(isset($hooks['ravand_retry']), 'The native retry hook is not registered.');
$failed = new ReflectionMethod('Ravand_Sync', 'failed');
$failed->setAccessible(true);

// A transient failure must leave both the backoff clock and a concrete event behind.
$failed->invoke(null, new RuntimeException('HTTP 503', 503), array());
$state = Ravand_Sync::state();
check_retry($state['retry_after'] > time(), 'The backoff clock was not set.');
check_retry(false !== wp_next_scheduled('ravand_retry'), 'A transient failure has no native retry.');
check_retry(false !== wp_next_scheduled('ravand_cron'), 'The native safety net was not restored.');

// Loading an updated plugin must restore a retry that was already waiting.
$events = array();
Ravand_Sync::register();
check_retry(false !== wp_next_scheduled('ravand_retry'), 'An existing backoff was stranded by an update.');

// If the Action Scheduler safety net is missing, a failure recreates it.
$events = array();
$as_events = array();
$as_initialized = 1;
$options['ravand_state'] = array();
$failed->invoke(null, new RuntimeException('HTTP 503', 503), array());
check_retry(1 === count($as_events) && 'ravand_tick' === $as_events[0]['hook'], 'The Action Scheduler safety net was not restored.');

echo "Ravand transient retry tests passed.\n";
