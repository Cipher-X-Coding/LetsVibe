<?php
defined('ABSPATH') || exit;

/** Settings screen under the WooCommerce menu. */
final class Ravand_Admin
{
    private const PAGE = 'ravand';

    public static function register(): void
    {
        add_action('admin_menu', static function () {
            $hook = add_submenu_page('woocommerce', 'روند', 'روند', 'manage_woocommerce', self::PAGE, array(self::class, 'render'));
            if ($hook) {
                add_action('load-' . $hook, static function () {
                    add_action('admin_enqueue_scripts', array(self::class, 'assets'));
                });
            }
        });
        foreach (array('connect', 'disconnect', 'settings', 'import', 'retry') as $action) {
            add_action('admin_post_ravand_' . $action, static fn() => self::handle($action));
        }
    }

    public static function assets(): void
    {
        $version = get_file_data(RAVAND_FILE, array('version' => 'Version'))['version'];
        foreach (array('admin', 'jalali-picker') as $name) {
            wp_enqueue_style('ravand-' . $name, plugins_url("assets/$name.css", RAVAND_FILE), array(), $version);
        }
        foreach (array('jalali-picker', 'admin') as $name) {
            wp_enqueue_script('ravand-' . $name, plugins_url("assets/$name.js", RAVAND_FILE), array(), $version, true);
        }
    }

    private static function handle(string $action): void
    {
        if (!current_user_can('manage_woocommerce')) {
            wp_die('دسترسی ندارید.', 403);
        }
        check_admin_referer('ravand_' . $action);
        try {
            self::$action();
            $notice = array('success', 'انجام شد.');
        } catch (Exception $e) {
            $notice = array('error', $e->getMessage());
        }
        set_transient('ravand_notice_' . get_current_user_id(), $notice, MINUTE_IN_SECONDS);
        wp_safe_redirect(admin_url('admin.php?page=' . self::PAGE));
        exit;
    }

    private static function field(string $name): string
    {
        return isset($_POST[$name]) ? sanitize_text_field(wp_unslash($_POST[$name])) : '';
    }

    private static function range(): string
    {
        $range = self::field('range');
        if ('custom' === $range) {
            $date = self::field('from');
            $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
            if (!$parsed || $parsed->format('Y-m-d') !== $date) {
                throw new RuntimeException('تاریخ شروع معتبر نیست.');
            }
            return $date;
        }
        $years = array('1' => 1, '2' => 2)[$range] ?? 0;
        return $years ? current_datetime()->modify("-$years years")->format('Y-m-d') : '';
    }

    private static function save_pii(): void
    {
        update_option('ravand_settings', array('pii' => '1' === self::field('pii')), false);
    }

    private static function connect(): void
    {
        $from = self::range();
        self::save_pii();
        Ravand_Sync::connect(self::field('server'), self::field('code'), $from);
    }

    private static function disconnect(): void
    {
        $connection = Ravand_Sync::connection();
        $error = null;
        if ($connection) {
            try {
                Ravand_Client::post($connection['server'], '/api/plugin/disconnect', array(), $connection);
            } catch (RuntimeException $e) {
                $error = $e;
            }
        }
        delete_option('ravand_connection');
        delete_option('ravand_state');
        Ravand_Queue::clear();
        as_unschedule_all_actions('', array(), Ravand_Sync::GROUP);
        wp_clear_scheduled_hook('ravand_cron');
        wp_clear_scheduled_hook('ravand_retry');
        if ($error) {
            throw new RuntimeException('اتصال در این سایت قطع شد، ولی سرور خبردار نشد. از داشبورد هم قطع کنید.');
        }
    }

    private static function settings(): void
    {
        self::save_pii();
        // Lets the server erase stored details right away when this is switched off.
        Ravand_Sync::set_state(array('notify' => true, 'retry_after' => 0));
        Ravand_Sync::schedule_flush();
        as_enqueue_async_action('ravand_carts_tick', array(), Ravand_Sync::GROUP);
    }

    private static function import(): void
    {
        Ravand_Sync::start_import(self::range());
    }

    private static function retry(): void
    {
        Ravand_Queue::retry();
        Ravand_Sync::set_state(array('retry_after' => 0));
        Ravand_Sync::schedule_cron();
        Ravand_Sync::flush();
        $error = Ravand_Sync::state()['last_error'] ?? '';
        if ($error) {
            throw new RuntimeException($error);
        }
    }

    public static function render(): void
    {
        $key = 'ravand_notice_' . get_current_user_id();
        $notice = get_transient($key);
        delete_transient($key);
        $connection = Ravand_Sync::connection();
        echo '<div class="wrap ravand" dir="rtl"><div class="rv-head">'
            . '<svg class="rv-logo" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#4f46e5"/>'
            . '<path d="M7 22l6-7 5 4 7-9" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
            . '<h1>روند — گزارش و تحلیل فروش</h1>'
            . '<button type="button" class="rv-button rv-theme" data-ravand-theme aria-pressed="false">پوستهٔ تیره</button>';
        printf('<span class="rv-badge%s">%s</span></div>', $connection ? ' on' : '', $connection ? '● متصل' : '○ قطع');
        if ($notice) {
            // Not WordPress's own "notice" class, whose script would move it out of the page.
            printf('<div class="rv-alert %s" role="status">%s</div>', esc_attr($notice[0]), esc_html($notice[1]));
        }
        if (!$connection) {
            self::form_open('connect');
            echo '<div class="rv-card"><h2>اتصال فروشگاه</h2><ol class="rv-steps">'
                . '<li>در داشبورد روند، «اتصال فروشگاه» را بزنید.</li><li>نشانی و کد را اینجا وارد کنید.</li></ol>';
            echo '<label class="rv-field"><span>نشانی سرور</span><input type="url" name="server" dir="ltr" required></label>';
            echo '<label class="rv-field"><span>کد اتصال</span><input type="text" name="code" dir="ltr" required autocomplete="off"></label>';
            self::range_fields();
            self::pii_field();
            echo '</div>';
            self::button('اتصال و ارسال سفارش‌ها', 'rv-primary');
            echo '</form></div>';
            return;
        }

        $state = Ravand_Sync::state();
        $counts = Ravand_Queue::counts();
        $cron = wp_next_scheduled('ravand_cron');
        $rows = array(
            'سرور' => $connection['server'],
            'سفارش‌های در صف' => !empty($state['importing']) ? 'در حال فهرست‌کردن سفارش‌ها…' : number_format_i18n($counts['pending']),
            'سفارش‌های ناموفق' => number_format_i18n($counts['failed']),
            'آخرین ارسال موفق' => empty($state['last_success']) ? '—' : wp_date('Y/m/d H:i', $state['last_success']),
            'آخرین خطا' => ($state['last_error'] ?? '') ?: '—',
            'زمان‌بندی WP-Cron' => $cron ? wp_date('Y/m/d H:i', $cron) : 'برنامه‌ریزی نشده',
            'آخرین اجرای WP-Cron' => empty($state['last_cron']) ? '—' : wp_date('Y/m/d H:i', $state['last_cron']),
        );
        echo '<div class="rv-card"><h2>وضعیت</h2><dl class="rv-facts">';
        foreach ($rows as $label => $value) {
            printf('<div><dt>%s</dt><dd><bdi>%s</bdi></dd></div>', esc_html($label), esc_html($value));
        }
        echo '</dl>';
        self::form_open('retry');
        self::button('ارسال همین حالا', 'rv-primary');
        echo '</form></div>';

        echo '<div class="rv-card"><h2>مشخصات مشتریان</h2>';
        self::form_open('settings');
        self::pii_field();
        self::button('ذخیره');
        echo '</form></div>';

        echo '<div class="rv-card"><h2>ارسال دوبارهٔ سفارش‌های قبلی</h2>';
        self::form_open('import');
        self::range_fields();
        self::button('ارسال دوباره');
        echo '</form></div>';

        echo '<div class="rv-card"><h2>قطع اتصال</h2><p class="rv-muted">داده‌های ارسال‌شده در داشبورد باقی می‌ماند.</p>';
        self::form_open('disconnect', ' data-confirm="اتصال این فروشگاه قطع شود؟" data-yes="قطع اتصال"');
        self::button('قطع اتصال', 'rv-danger');
        echo '</form></div></div>';
    }

    /** `$attributes` is fixed markup written in this file, never input. */
    private static function form_open(string $action, string $attributes = ''): void
    {
        printf('<form method="post" action="%s"%s>', esc_url(admin_url('admin-post.php')), $attributes);
        printf('<input type="hidden" name="action" value="ravand_%s">', esc_attr($action));
        wp_nonce_field('ravand_' . $action);
    }

    private static function button(string $text, string $style = ''): void
    {
        printf('<button type="submit" class="rv-button %s">%s</button>', esc_attr($style), esc_html($text));
    }

    private static function range_fields(): void
    {
        echo '<div class="rv-row rv-field"><div><span>سفارش‌های قبلی</span><select name="range" aria-label="سفارش‌های قبلی">'
            . '<option value="all">همهٔ سفارش‌ها</option><option value="2">دو سال اخیر</option>'
            . '<option value="1">یک سال اخیر</option><option value="custom">از تاریخ دلخواه</option></select></div>'
            . '<span class="ravand-date"><input type="hidden" name="from">'
            . '<button type="button" class="rv-trigger" aria-haspopup="dialog" aria-expanded="false">انتخاب تاریخ</button></span></div>';
    }

    private static function pii_field(): void
    {
        printf(
            '<label class="rv-toggle"><span>ارسال نام، موبایل، ایمیل و نشانی مشتریان</span><input type="checkbox" role="switch" name="pii" value="1" %s></label>'
            . '<p class="rv-muted">خاموش‌کردن، مشخصاتِ قبلاً ارسال‌شده را هم از سرور پاک می‌کند. استان و شهر همیشه ارسال می‌شود. روشن که باشد، سبدهای رهاشدهٔ کسانی که شماره دارند هم فرستاده می‌شود.</p>',
            checked(Ravand_Sync::pii_enabled(), true, false)
        );
    }
}
