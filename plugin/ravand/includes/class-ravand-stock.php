<?php
defined('ABSPATH') || exit;

/**
 * Sends how much of each product and variation is in stock, and the address of its picture. It only reads the shop: each time a whole
 * picture is sent in pages, and the server drops what was not in the latest one.
 */
final class Ravand_Stock
{
    private const BATCH = 200;

    public static function register(): void
    {
        add_action('ravand_stock', array(self::class, 'start'));
        add_action('ravand_stock_tick', array(self::class, 'start'));
        add_action('ravand_stock_page', array(self::class, 'page'), 10, 2);
        foreach (array('woocommerce_product_set_stock', 'woocommerce_variation_set_stock',
            'woocommerce_product_set_stock_status', 'woocommerce_variation_set_stock_status') as $hook) {
            add_action($hook, array(self::class, 'changed'), 20, 0);
        }
        add_action('action_scheduler_init', static function () {
            if (Ravand_Sync::connection() && !as_has_scheduled_action('ravand_stock_tick', array(), Ravand_Sync::GROUP)) {
                as_schedule_recurring_action(time(), HOUR_IN_SECONDS, 'ravand_stock_tick', array(), Ravand_Sync::GROUP);
            }
        });
    }

    /** Sales change stock all the time, so changes are gathered for a few minutes. */
    public static function changed(): void
    {
        if (Ravand_Sync::connection() && function_exists('as_schedule_single_action') && did_action('action_scheduler_init')) {
            as_schedule_single_action(time() + 5 * MINUTE_IN_SECONDS, 'ravand_stock', array(), Ravand_Sync::GROUP, true);
        }
    }

    public static function start(): void
    {
        self::page((int) floor(microtime(true) * 1000), 0);
    }

    public static function page(int $snapshot, int $after): void
    {
        global $wpdb;
        $connection = Ravand_Sync::connection();
        if (!$connection) {
            return;
        }
        $ids = array_map('intval', $wpdb->get_col($wpdb->prepare(
            "SELECT ID FROM {$wpdb->posts} WHERE post_type IN ('product', 'product_variation')
             AND post_status IN ('publish', 'private') AND ID > %d ORDER BY ID LIMIT %d",
            $after,
            self::BATCH
        )));
        $items = array();
        foreach ($ids as $id) {
            $product = wc_get_product($id);
            if ($product) {
                $row = self::row($product);
                if ($row) {
                    $items[] = $row;
                }
            }
        }
        $done = count($ids) < self::BATCH;
        try {
            Ravand_Client::post($connection['server'], '/api/plugin/stock', array(
                'snapshotAt' => $snapshot, 'items' => $items, 'done' => $done,
            ), $connection);
        } catch (RuntimeException $e) {
            // The next hourly run sends a whole new picture.
            wc_get_logger()->warning('Stock not sent: ' . $e->getMessage(), array('source' => 'ravand'));
            return;
        }
        if (!$done) {
            as_enqueue_async_action('ravand_stock_page', array($snapshot, end($ids)), Ravand_Sync::GROUP);
        }
    }

    /** One thing whose stock is counted: a product, a variation, or a product whose variations share stock. */
    private static function row(WC_Product $product): ?array
    {
        $variation = $product instanceof WC_Product_Variation;
        if ($variation) {
            $parent = wc_get_product($product->get_parent_id());
            // 'parent' means the stock is the product's, which has its own row.
            if (!$parent || !in_array($parent->get_status(), array('publish', 'private'), true) || 'parent' === $product->get_manage_stock()) {
                return null;
            }
            $name = wc_get_formatted_variation($product, true, false, false);
        } else {
            if ($product->is_type('variable')) {
                $shared = array_filter($product->get_children(), static function ($id) {
                    $child = wc_get_product($id);
                    return $child && 'parent' === $child->get_manage_stock();
                });
                if (!$shared) {
                    return null;
                }
            } elseif (!$product->is_type('simple')) {
                return null;
            }
            $parent = $product;
            $name = '';
        }
        return array(
            'productId' => $parent->get_id(),
            'variationId' => $variation ? $product->get_id() : 0,
            'productName' => self::text($parent->get_name()),
            'name' => self::text($name),
            // Null when the shop does not count this one; only in or out of stock is known then.
            'quantity' => true === $product->get_manage_stock() ? (float) $product->get_stock_quantity() : null,
            'status' => $product->get_stock_status(),
            // What one piece cost, for the value of the stock.
            'cost' => Ravand_Serializer::cost_of($product),
            // A variation without its own picture answers with its product's.
            'image' => (string) wp_get_attachment_image_url($product->get_image_id(), 'thumbnail'),
        );
    }

    private static function text(string $value): string
    {
        return mb_substr(html_entity_decode(wp_strip_all_tags($value), ENT_QUOTES), 0, 200);
    }
}
