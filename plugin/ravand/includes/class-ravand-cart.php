<?php
defined('ABSPATH') || exit;

/**
 * Tells which carts were left with something in them. WooCommerce already keeps every cart in its session
 * table; this only notes when a cart was last changed, and reads. Only carts whose owner is known by a phone
 * number are sent, and only while sending customer details is on; of the others just the count.
 */
final class Ravand_Cart
{
    /** How long a cart stays worth telling about, and how many are told. */
    private const DAYS = 7;
    private const MOST = 500;

    public static function register(): void
    {
        foreach (array('woocommerce_add_to_cart', 'woocommerce_cart_item_removed', 'woocommerce_cart_item_restored',
            'woocommerce_after_cart_item_quantity_update') as $hook) {
            add_action($hook, array(self::class, 'touched'), 20, 0);
        }
        add_action('woocommerce_checkout_update_order_review', array(self::class, 'typed'));
        add_action('ravand_carts_tick', array(self::class, 'send'));
        add_action('action_scheduler_init', static function () {
            if (Ravand_Sync::connection() && !as_has_scheduled_action('ravand_carts_tick', array(), Ravand_Sync::GROUP)) {
                as_schedule_recurring_action(time(), 15 * MINUTE_IN_SECONDS, 'ravand_carts_tick', array(), Ravand_Sync::GROUP);
            }
        });
    }

    public static function touched(): void
    {
        if (Ravand_Sync::connection() && WC()->session) {
            WC()->session->set('ravand_cart_at', time());
        }
    }

    /** The classic checkout page sends its fields as they are filled in; a guest is only known from them. */
    public static function typed($posted): void
    {
        if (!Ravand_Sync::connection() || !Ravand_Sync::pii_enabled() || !WC()->session) {
            return;
        }
        parse_str((string) $posted, $fields);
        $phone = sanitize_text_field((string) ($fields['billing_phone'] ?? ''));
        if ($phone) {
            WC()->session->set('ravand_contact', array(
                'phone' => $phone,
                'name' => sanitize_text_field(trim(($fields['billing_first_name'] ?? '') . ' ' . ($fields['billing_last_name'] ?? ''))),
            ));
        }
    }

    public static function send(): void
    {
        global $wpdb;
        $connection = Ravand_Sync::connection();
        if (!$connection) {
            return;
        }
        $rows = $wpdb->get_results($wpdb->prepare(
            "SELECT session_key, session_value FROM {$wpdb->prefix}woocommerce_sessions
             WHERE session_expiry > %d AND session_value LIKE %s ORDER BY session_id DESC LIMIT 3000",
            time(),
            '%' . $wpdb->esc_like('ravand_cart_at') . '%'
        ));
        $pii = Ravand_Sync::pii_enabled();
        $carts = array();
        $anonymous = 0;
        foreach ($rows as $row) {
            $session = maybe_unserialize($row->session_value);
            if (!is_array($session)) {
                continue;
            }
            $read = static fn(string $key) => maybe_unserialize($session[$key] ?? '');
            $at = (int) $read('ravand_cart_at');
            $lines = $read('cart');
            if ($at < time() - self::DAYS * DAY_IN_SECONDS || !is_array($lines) || !$lines) {
                continue;
            }
            list($phone, $name) = self::owner((string) $row->session_key, $read('customer'), $read('ravand_contact'));
            if (strlen(preg_replace('/\D/u', '', $phone)) < 7) {
                $anonymous++;
                continue;
            }
            if (!$pii || count($carts) >= self::MOST) {
                continue;
            }
            $items = array();
            $total = 0.0;
            foreach ($lines as $line) {
                $product = wc_get_product(!empty($line['variation_id']) ? $line['variation_id'] : ($line['product_id'] ?? 0));
                if (!$product) {
                    continue;
                }
                $items[] = array('name' => self::text($product->get_name(), 500), 'quantity' => (float) $line['quantity']);
                $total += (float) ($line['line_total'] ?? 0) + (float) ($line['line_tax'] ?? 0);
            }
            if (!$items) {
                continue;
            }
            $carts[] = array(
                // The session key opens the cart, so it never leaves the shop.
                'key' => hash_hmac('sha256', (string) $row->session_key, wp_salt('auth')),
                'at' => gmdate('c', $at),
                'name' => self::text($name, 300),
                'phone' => self::text($phone, 60),
                'total' => $total,
                'items' => array_slice($items, 0, 100),
            );
        }
        try {
            Ravand_Client::post($connection['server'], '/api/plugin/carts', array('anonymous' => $anonymous, 'carts' => $carts), $connection);
        } catch (RuntimeException $e) {
            // The next run sends them all again.
            wc_get_logger()->warning('Carts not sent: ' . $e->getMessage(), array('source' => 'ravand'));
        }
    }

    /** @return array{0:string,1:string} phone and name, each empty when not known */
    private static function owner(string $key, $customer, $typed): array
    {
        $customer = is_array($customer) ? $customer : array();
        $typed = is_array($typed) ? $typed : array();
        $phone = (string) (($customer['phone'] ?? '') ?: ($typed['phone'] ?? ''));
        $name = trim(($customer['first_name'] ?? '') . ' ' . ($customer['last_name'] ?? '')) ?: (string) ($typed['name'] ?? '');
        // A signed-in customer's session is under their user id.
        $user = ctype_digit($key) ? get_userdata((int) $key) : false;
        if ($user) {
            $phone = $phone ?: (string) get_user_meta($user->ID, 'billing_phone', true);
            // Shops with sign-in by phone use the number as the user name.
            if (!$phone && preg_match('/^(\+?98|0)?9\d{9}$/', $user->user_login)) {
                $phone = $user->user_login;
            }
            $name = $name ?: trim($user->first_name . ' ' . $user->last_name);
        }
        return array($phone, $name);
    }

    private static function text(string $value, int $length): string
    {
        return mb_substr(html_entity_decode(wp_strip_all_tags($value), ENT_QUOTES), 0, $length);
    }
}
