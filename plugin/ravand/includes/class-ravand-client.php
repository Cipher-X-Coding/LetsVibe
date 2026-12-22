<?php
defined('ABSPATH') || exit;

/** Talks to the Ravand server. */
final class Ravand_Client
{
    /** Must stay identical to signature() in apps/api/src/sync/secrets.ts. */
    public static function signature(string $secret, string $time, string $path, string $body): string
    {
        return hash_hmac('sha256', $time . "\n" . $path . "\n" . hash('sha256', $body), $secret);
    }

    /** HTTPS is required, except towards this machine for development. */
    public static function normalize_server(string $url): string
    {
        $url = untrailingslashit(esc_url_raw(trim($url), array('http', 'https')));
        $scheme = wp_parse_url($url, PHP_URL_SCHEME);
        $local = in_array(wp_parse_url($url, PHP_URL_HOST), array('localhost', '127.0.0.1'), true);
        if (!$url || ('https' !== $scheme && !$local)) {
            throw new RuntimeException('نشانی سرور باید با https شروع شود.');
        }
        return $url;
    }

    /**
     * @param array{store_id:string,secret:string}|null $connection Signs the request when given.
     * @return array<string,mixed>
     */
    public static function post(string $server, string $path, array $data, ?array $connection = null): array
    {
        $body = wp_json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        $headers = array('Content-Type' => 'application/json');
        if ($connection) {
            $time = (string) time();
            $headers['X-Ravand-Store'] = $connection['store_id'];
            $headers['X-Ravand-Time'] = $time;
            $headers['X-Ravand-Signature'] = self::signature($connection['secret'], $time, $path, $body);
        }
        $response = wp_remote_post($server . $path, array(
            'headers' => $headers,
            'body' => $body,
            'timeout' => 20,
            'redirection' => 0,
        ));
        if (is_wp_error($response)) {
            throw new RuntimeException($response->get_error_message());
        }
        $status = wp_remote_retrieve_response_code($response);
        $result = json_decode(wp_remote_retrieve_body($response), true);
        if (200 !== $status) {
            $message = is_array($result) && is_string($result['message'] ?? null) ? $result['message'] : 'HTTP ' . $status;
            throw new RuntimeException($message, $status);
        }
        return is_array($result) ? $result : array();
    }
}
