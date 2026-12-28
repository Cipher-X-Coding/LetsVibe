<?php
defined('ABSPATH') || exit;

/** Turns a WooCommerce order into the shape of apps/api/src/sync/payload.ts. */
final class Ravand_Serializer
{
    public static function order(WC_Order $order, bool $pii): array
    {
        $ships = '' !== $order->get_shipping_state() . $order->get_shipping_city() . $order->get_shipping_address_1();
        $type = $ships ? 'shipping' : 'billing';
        $country = $order->{"get_{$type}_country"}();
        $state = $order->{"get_{$type}_state"}();
        $states = $country ? WC()->countries->get_states($country) : array();
        $province = is_array($states) && isset($states[$state]) ? html_entity_decode($states[$state]) : $state;

        // A keyed hash: the same buyer is recognisable without revealing who they are.
        $identity = strtolower(trim($order->get_billing_phone() ?: $order->get_billing_email()));

        $fees = 0.0;
        foreach ($order->get_items('fee') as $fee) {
            $fees += (float) $fee->get_total();
        }
        $coupons = array();
        foreach ($order->get_items('coupon') as $coupon) {
            $coupons[] = array('code' => self::text($coupon->get_code()), 'discount' => (float) $coupon->get_discount());
        }

        return array(
            'id' => $order->get_id(),
            'number' => self::text($order->get_order_number(), 60),
            'status' => self::text($order->get_status(), 60),
            'currency' => self::text($order->get_currency(), 10),
            'total' => (float) $order->get_total(),
            'totalTax' => (float) $order->get_total_tax(),
            'shippingTotal' => (float) $order->get_shipping_total(),
            'shippingTax' => (float) $order->get_shipping_tax(),
            'discountTotal' => (float) $order->get_discount_total(),
            'feeTotal' => $fees,
            'paymentMethod' => self::text($order->get_payment_method_title() ?: $order->get_payment_method()),
            'shippingMethod' => self::text($order->get_shipping_method(), 400),
            'province' => self::text($province),
            'city' => self::text($order->{"get_{$type}_city"}()),
            'customerKey' => $identity ? hash_hmac('sha256', $identity, wp_salt('auth')) : '',
            'source' => self::source($order),
            'customer' => $pii ? array(
                'name' => self::text(trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name()), 300),
                'mobile' => self::text($order->get_billing_phone(), 60),
                'email' => self::text($order->get_billing_email(), 300),
                'address' => self::text(implode('، ', array_filter(array(
                    $order->{"get_{$type}_address_1"}(),
                    $order->{"get_{$type}_address_2"}(),
                    $order->{"get_{$type}_postcode"}(),
                ))), 1000),
            ) : null,
            'coupons' => array_slice($coupons, 0, 100),
            'createdAt' => self::date($order->get_date_created()) ?? gmdate('c', 0),
            'paidAt' => self::date($order->get_date_paid()),
            'items' => array_map(
                fn($item) => self::item($item) + array('unitCost' => self::unit_cost($item, $order->get_currency())),
                array_values($order->get_items())
            ),
            'refunds' => array_map(array(self::class, 'refund'), $order->get_refunds()),
        );
    }

    /** Which way the buyer came, as WooCommerce's order attribution recorded it; null when it recorded nothing. */
    private static function source(WC_Order $order): ?array
    {
        $read = fn(string $key, int $limit) => self::text((string) $order->get_meta('_wc_order_attribution_' . $key), $limit);
        $type = $read('source_type', 20);
        return '' === $type ? null : array(
            'type' => $type,
            'name' => $read('utm_source', 200),
            'medium' => $read('utm_medium', 100),
            'campaign' => $read('utm_campaign', 200),
        );
    }

    private static function item(WC_Order_Item_Product $item): array
    {
        $terms = $item->get_product_id() ? get_the_terms($item->get_product_id(), 'product_cat') : false;
        $categories = array();
        foreach (is_array($terms) ? array_slice($terms, 0, 100) : array() as $term) {
            $categories[] = array('id' => $term->term_id, 'name' => self::text(html_entity_decode($term->name)));
        }
        return array(
            'id' => $item->get_id(),
            'productId' => $item->get_product_id(),
            'variationId' => $item->get_variation_id(),
            'name' => self::text($item->get_name(), 500),
            // The parent product's name, so that variations can be grouped under it.
            'productName' => self::text($item->get_product_id() ? html_entity_decode(get_the_title($item->get_product_id())) : '', 500),
            'quantity' => (float) $item->get_quantity(),
            'total' => (float) $item->get_total(),
            'tax' => (float) $item->get_total_tax(),
            'categories' => $categories,
            'attributes' => self::attributes($item),
        );
    }

    /**
     * What one piece of this line cost the shop, in the order's money; null when it is not known.
     * Only read: nothing is written to the site.
     */
    private static function unit_cost(WC_Order_Item_Product $item, string $currency): ?float
    {
        // A colour or size has its own cost; it does not borrow the parent product's.
        $product = wc_get_product($item->get_variation_id() ?: $item->get_product_id());
        if (!$product) {
            return null;
        }
        $cost = self::cost_of($product);
        $shop = get_woocommerce_currency();
        if (null === $cost || $currency === $shop) {
            return $cost;
        }
        // Costs are entered in the shop's money; only toman and rial can be told into each other.
        $rials = array('IRT' => 10, 'IRR' => 1);
        return isset($rials[$shop], $rials[$currency]) ? $cost * $rials[$shop] / $rials[$currency] : null;
    }

    /** What one piece of a product cost the shop, in the shop's money; null when it was not written. */
    public static function cost_of(WC_Product $product): ?float
    {
        foreach (array('_cost', '_variation_cost', '_cogs_value') as $key) {
            $value = '_cogs_value' === $key ? get_post_meta($product->get_id(), $key, true) : $product->get_meta($key);
            if (is_numeric($value) && (float) $value >= 0) {
                return (float) $value;
            }
        }
        return null;
    }

    /** The options that make this a variation, such as its colour and size, as the shopper sees them. */
    private static function attributes(WC_Order_Item_Product $item): array
    {
        if (!$item->get_variation_id()) {
            return array();
        }
        $product = wc_get_product($item->get_product_id());
        // The order line keeps each chosen option under the attribute's key.
        $keys = array();
        if ($product) {
            foreach ($product->get_attributes() as $key => $attribute) {
                if ($attribute instanceof WC_Product_Attribute && $attribute->get_variation()) {
                    $keys[$key] = $attribute->get_name();
                }
            }
        } else {
            // The product is gone: only the shop-wide attributes can still be told apart from other line data.
            foreach ($item->get_meta_data() as $meta) {
                if (str_starts_with((string) $meta->key, 'pa_')) {
                    $keys[$meta->key] = $meta->key;
                }
            }
        }
        $attributes = array();
        foreach (array_slice($keys, 0, 20, true) as $key => $name) {
            $value = $item->get_meta((string) $key);
            if (!is_scalar($value) || '' === (string) $value) {
                continue;
            }
            // WooCommerce can store a variation option as a URL-encoded slug.
            // Keep the original lookup for existing terms, then use the readable value as fallback.
            $raw_value = (string) $value;
            $value = rawurldecode($raw_value);
            $taxonomy = taxonomy_exists((string) $key);
            $term = $taxonomy ? get_term_by('slug', $raw_value, (string) $key) : false;
            if (!$term && $taxonomy && $value !== $raw_value) {
                $term = get_term_by('slug', $value, (string) $key);
            }
            $attributes[] = array(
                'name' => self::text(html_entity_decode(wc_attribute_label($name, $product ?: null))),
                'value' => self::text(html_entity_decode($term ? $term->name : $value)),
            );
        }
        return $attributes;
    }

    private static function refund(WC_Order_Refund $refund): array
    {
        $items = array();
        foreach ($refund->get_items() as $item) {
            $items[] = array(
                'productId' => $item->get_product_id(),
                'variationId' => $item->get_variation_id(),
                'quantity' => abs((float) $item->get_quantity()),
                'total' => abs((float) $item->get_total()),
                'tax' => abs((float) $item->get_total_tax()),
            );
        }
        return array(
            'id' => $refund->get_id(),
            'createdAt' => self::date($refund->get_date_created()) ?? gmdate('c', 0),
            'total' => abs((float) $refund->get_amount()),
            'tax' => abs((float) $refund->get_total_tax()),
            'shipping' => abs((float) $refund->get_shipping_total()),
            'items' => $items,
        );
    }

    private static function date(?WC_DateTime $date): ?string
    {
        return $date ? gmdate('c', $date->getTimestamp()) : null;
    }

    /** The server limits lengths in UTF-16 units; cutting at half is always within them. */
    private static function text($value, int $max = 200): string
    {
        $value = (string) $value;
        return mb_strlen($value) > intdiv($max, 2) ? mb_substr($value, 0, intdiv($max, 2)) : $value;
    }
}
