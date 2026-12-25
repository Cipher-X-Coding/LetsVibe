<?php
defined('WP_UNINSTALL_PLUGIN') || exit;

global $wpdb;
$wpdb->query("DROP TABLE IF EXISTS {$wpdb->prefix}ravand_queue");
$wpdb->query("DROP TABLE IF EXISTS {$wpdb->prefix}ravand_known");
foreach (array('ravand_connection', 'ravand_settings', 'ravand_state', 'ravand_schema_version', 'ravand_known_owner') as $option) {
    delete_option($option);
}
