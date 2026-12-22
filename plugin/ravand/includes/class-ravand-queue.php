<?php
defined('ABSPATH') || exit;

/**
 * Orders waiting to be sent. A row is removed only after the server confirms it,
 * so an outage delays data but does not lose it.
 */
final class Ravand_Queue
{
    public const MAX_ATTEMPTS = 3;

    public static function table(): string
    {
        global $wpdb;
        return $wpdb->prefix . 'ravand_queue';
    }

    public static function install(): void
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $table = self::table();
        $charset = $wpdb->get_charset_collate();
        dbDelta("CREATE TABLE $table (
            order_id bigint(20) unsigned NOT NULL,
            version int(10) unsigned NOT NULL DEFAULT 1,
            priority tinyint(3) unsigned NOT NULL DEFAULT 0,
            is_import tinyint(3) unsigned NOT NULL DEFAULT 0,
            attempts tinyint(3) unsigned NOT NULL DEFAULT 0,
            PRIMARY KEY  (order_id),
            KEY priority (priority, order_id)
        ) $charset;");
    }

    /** @param int[] $ids Live changes get priority over the history import. */
    public static function add(array $ids, bool $import = false): void
    {
        global $wpdb;
        $table = self::table();
        $flag = $import ? 1 : 0;
        foreach (array_chunk($ids, 500) as $chunk) {
            $values = implode(',', array_map(static fn($id) => sprintf('(%d,%d,%d)', $id, $flag, $flag), $chunk));
            $wpdb->query("INSERT INTO $table (order_id, priority, is_import) VALUES $values
                ON DUPLICATE KEY UPDATE version = version + 1, attempts = 0,
                priority = LEAST(priority, VALUES(priority)), is_import = GREATEST(is_import, VALUES(is_import))");
        }
    }

    public static function next(int $limit): array
    {
        global $wpdb;
        $table = self::table();
        return $wpdb->get_results($wpdb->prepare(
            "SELECT order_id, version, is_import FROM $table WHERE attempts < %d ORDER BY priority, order_id LIMIT %d",
            self::MAX_ATTEMPTS,
            $limit
        ));
    }

    /** Leaves the row in place if the order changed again while it was being sent. */
    public static function done(int $order_id, int $version): void
    {
        global $wpdb;
        $wpdb->delete(self::table(), array('order_id' => $order_id, 'version' => $version), array('%d', '%d'));
    }

    public static function fail(int $order_id, bool $give_up = false): void
    {
        global $wpdb;
        $table = self::table();
        $attempts = $give_up ? (string) self::MAX_ATTEMPTS : 'attempts + 1';
        $wpdb->query($wpdb->prepare("UPDATE $table SET attempts = $attempts, priority = 2 WHERE order_id = %d", $order_id));
    }

    /** @return array{pending:int,import:int,failed:int} */
    public static function counts(): array
    {
        global $wpdb;
        $table = self::table();
        $row = $wpdb->get_row($wpdb->prepare(
            "SELECT SUM(attempts < %d) AS pending, SUM(attempts < %d AND is_import = 1) AS import,
                    SUM(attempts >= %d) AS failed FROM $table",
            self::MAX_ATTEMPTS,
            self::MAX_ATTEMPTS,
            self::MAX_ATTEMPTS
        ));
        return array('pending' => (int) $row->pending, 'import' => (int) $row->import, 'failed' => (int) $row->failed);
    }

    public static function clear(): void
    {
        global $wpdb;
        $wpdb->query('DELETE FROM ' . self::table());
    }
}
