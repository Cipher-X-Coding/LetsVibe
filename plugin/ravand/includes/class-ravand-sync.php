<?php
defined('ABSPATH') || exit;

/**
 * Watches order changes and sends them in the background. The hooks only write to
 * the queue table, so checkout never waits for the Ravand server.
 */
final class Ravand_Sync
{
    public const GROUP = 'ravand';
    private const BATCH = 50;

    public static function register(): void
    {
        foreach (array('woocommerce_new_order', 'woocommerce_update_order', 'woocommerce_order_status_changed',
            'woocommerce_order_refunded', 'woocommerce_trash_order', 'woocommerce_untrash_order',
            'woocommerce_before_delete_order') as $hook) {
            add_action($hook, array(self::class, 'changed'), 20, 1);
        }
        add_action('woocommerce_refund_deleted', static fn($refund_id, $order_id) => self::changed($order_id), 20, 2);
        // With the legacy post storage, the admin screens trash and delete orders as posts.
        foreach (array('trashed_post', 'untrashed_post', 'before_delete_post') as $hook) {
            add_action($hook, static function ($post_id) {
                if ('shop_order' === get_post_type($post_id)) {
                    self::changed($post_id);
                }
            });
        }

        add_action('ravand_tick', array(self::class, 'flush'));
        add_action('ravand_flush', array(self::class, 'flush'));
        add_action('ravand_import', array(self::class, 'import'));
        add_action('action_scheduler_init', static function () {
            // Safety net: retries after outages and picks up anything a lost request left behind.
            if (self::connection() && !as_has_scheduled_action('ravand_tick', array(), self::GROUP)) {
                as_schedule_recurring_action(time(), MINUTE_IN_SECONDS, 'ravand_tick', array(), self::GROUP);
            }
        });
    }

    /** @return array{server:string,store_id:string,secret:string}|null */
    public static function connection(): ?array
    {
        $connection = get_option('ravand_connection');
        return is_array($connection) ? $connection : null;
    }

    public static function pii_enabled(): bool
    {
        return (bool) (get_option('ravand_settings')['pii'] ?? false);
    }

    public static function state(): array
    {
        return (array) get_option('ravand_state', array());
    }

    public static function set_state(array $changes): void
    {
        update_option('ravand_state', array_merge(self::state(), $changes), false);
    }

    public static function store_info(): array
    {
        return array(
            'name' => mb_substr(html_entity_decode(get_bloginfo('name'), ENT_QUOTES) ?: home_url(), 0, 100),
            'currency' => get_woocommerce_currency(),
            'timezone' => wp_timezone_string(),
            'piiEnabled' => self::pii_enabled(),
        );
    }

    public static function changed($order_id): void
    {
        // Refunds and subscriptions share some hooks; only real orders are queued.
        if (!self::connection() || 'shop_order' !== \Automattic\WooCommerce\Utilities\OrderUtil::get_order_type($order_id)) {
            return;
        }
        Ravand_Queue::add(array((int) $order_id));
        self::schedule_flush();
    }

    public static function schedule_flush(): void
    {
        if (function_exists('as_enqueue_async_action') && did_action('action_scheduler_init')) {
            as_enqueue_async_action('ravand_flush', array(), self::GROUP, true);
        }
    }

    /** Exchanges a dashboard code for a signing key, then queues the history. */
    public static function connect(string $server, string $code, string $from): void
    {
        $server = Ravand_Client::normalize_server($server);
        $result = Ravand_Client::post($server, '/api/plugin/connect', array_merge(
            self::store_info(),
            array('code' => $code, 'url' => home_url())
        ));
        if (empty($result['storeId']) || empty($result['secret'])) {
            throw new RuntimeException('پاسخ سرور نامعتبر است.');
        }
        Ravand_Queue::install();
        Ravand_Queue::clear();
        update_option('ravand_connection', array(
            'server' => $server, 'store_id' => $result['storeId'], 'secret' => $result['secret'],
        ), false);
        delete_option('ravand_state');
        self::start_import($from);
        as_enqueue_async_action('ravand_stock', array(), self::GROUP);
    }

    /** @param string $from Y-m-d in the store's timezone, or empty for the whole history. */
    public static function start_import(string $from): void
    {
        self::set_state(array('importing' => true, 'import_total' => 0, 'retry_after' => 0));
        as_enqueue_async_action('ravand_import', array($from), self::GROUP);
    }

    public static function import(string $from = ''): void
    {
        $query = array(
            'type' => 'shop_order',
            'status' => array_keys(wc_get_order_statuses()),
            'limit' => -1,
            'return' => 'ids',
        );
        if ($from) {
            $query['date_created'] = '>=' . (new DateTimeImmutable($from . ' 00:00:00', wp_timezone()))->getTimestamp();
        }
        // All ids at once: paging by offset could skip orders when some are deleted midway.
        $ids = wc_get_orders($query);
        Ravand_Queue::add($ids, true);
        self::set_state(array('importing' => false, 'import_total' => count($ids), 'notify' => true));
        self::schedule_flush();
    }

    /** Sends one batch. */
    public static function flush(): void
    {
        global $wpdb;
        $connection = self::connection();
        if (!$connection || (self::state()['retry_after'] ?? 0) > time()) {
            return;
        }
        $lock = $wpdb->prefix . 'ravand_flush';
        if (!$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 0)', $lock))) {
            return;
        }
        try {
            self::send($connection);
        } finally {
            $wpdb->query($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock));
        }
    }

    private static function send(array $connection): void
    {
        $state = self::state();
        // After the server rejects a batch, send one at a time to find the bad order.
        $rows = Ravand_Queue::next(!empty($state['one_by_one']) ? 1 : self::BATCH);
        if (!$rows && empty($state['notify'])) {
            return;
        }
        // Taken before reading, so a later snapshot always reflects later data.
        $snapshot = (int) floor(microtime(true) * 1000);
        $orders = array();
        $deleted = array();
        $sent = array();
        $import_sent = 0;
        foreach ($rows as $row) {
            $id = (int) $row->order_id;
            try {
                $order = wc_get_order($id);
                if (!$order instanceof WC_Order || $order->has_status(array('trash', 'auto-draft', 'checkout-draft'))) {
                    $deleted[] = $id;
                } else {
                    $orders[] = Ravand_Serializer::order($order, self::pii_enabled());
                }
                $sent[] = $row;
                $import_sent += (int) $row->is_import;
            } catch (Throwable $e) {
                Ravand_Queue::fail($id);
                wc_get_logger()->error("Order $id could not be read: " . $e->getMessage(), array('source' => 'ravand'));
            }
        }

        $counts = Ravand_Queue::counts();
        $total = (int) ($state['import_total'] ?? 0);
        try {
            Ravand_Client::post($connection['server'], '/api/plugin/sync', array(
                'store' => self::store_info(),
                'snapshotAt' => $snapshot,
                'orders' => $orders,
                'deleted' => $deleted,
                'pending' => max(0, $counts['pending'] - count($sent)),
                'importTotal' => $total,
                'importDone' => max(0, $total - max(0, $counts['import'] - $import_sent)),
            ), $connection);
        } catch (RuntimeException $e) {
            self::failed($e, $sent);
            return;
        }
        foreach ($sent as $row) {
            Ravand_Queue::done((int) $row->order_id, (int) $row->version);
        }
        $more = Ravand_Queue::counts()['pending'] > 0;
        self::set_state(array(
            'last_success' => time(), 'last_error' => '', 'failures' => 0, 'retry_after' => 0,
            'notify' => false, 'one_by_one' => $more && !empty($state['one_by_one']),
        ));
        if ($more) {
            // Not "unique": the running action itself would count as a duplicate.
            as_enqueue_async_action('ravand_flush', array(), self::GROUP);
        }
    }

    private static function failed(RuntimeException $e, array $sent): void
    {
        wc_get_logger()->warning('Sync failed: ' . $e->getMessage(), array('source' => 'ravand'));
        if (400 === $e->getCode()) {
            if (1 === count($sent)) {
                Ravand_Queue::fail((int) $sent[0]->order_id, true);
            }
            self::set_state(array('one_by_one' => true, 'last_error' => $e->getMessage()));
            return;
        }
        $failures = 1 + (int) (self::state()['failures'] ?? 0);
        self::set_state(array(
            'failures' => $failures,
            'last_error' => $e->getMessage(),
            'retry_after' => time() + min(HOUR_IN_SECONDS, 30 * (2 ** min($failures - 1, 7))),
        ));
    }
}
