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
            'items' => array_map(array(self::class, 'item'), array_values($order->get_items())),
            'refunds' => array_map(array(self::class, 'refund'), $order->get_refunds()),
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
        );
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
