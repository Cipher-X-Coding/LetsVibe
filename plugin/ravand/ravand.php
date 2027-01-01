<?php
/**
 * Plugin Name: Ravand (روند)
 * Description: ارسال سفارش‌های ووکامرس به داشبورد گزارش و تحلیل فروش «روند».
 * Version: 0.12.3
 * Requires at least: 7.0
 * Requires PHP: 8.1
 * Requires Plugins: woocommerce
 * WC requires at least: 11.0
 */

defined('ABSPATH') || exit;

define('RAVAND_FILE', __FILE__);

require __DIR__ . '/includes/class-ravand-client.php';
require __DIR__ . '/includes/class-ravand-queue.php';
require __DIR__ . '/includes/class-ravand-serializer.php';
require __DIR__ . '/includes/class-ravand-sync.php';
require __DIR__ . '/includes/class-ravand-stock.php';
require __DIR__ . '/includes/class-ravand-cart.php';
require __DIR__ . '/includes/class-ravand-admin.php';

add_action('before_woocommerce_init', static function () {
    if (class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', RAVAND_FILE, true);
    }
});

register_activation_hook(RAVAND_FILE, array('Ravand_Queue', 'install'));
register_deactivation_hook(RAVAND_FILE, static function () {
    if (function_exists('as_unschedule_all_actions')) {
        as_unschedule_all_actions('', array(), Ravand_Sync::GROUP);
    }
    wp_clear_scheduled_hook('ravand_cron');
    wp_clear_scheduled_hook('ravand_retry');
});

add_action('plugins_loaded', static function () {
    if (!class_exists('WooCommerce')) {
        return;
    }
    Ravand_Sync::register();
    Ravand_Stock::register();
    Ravand_Cart::register();
    Ravand_Admin::register();
});
