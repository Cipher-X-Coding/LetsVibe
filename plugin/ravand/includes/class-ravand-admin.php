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
        wp_enqueue_style('ravand-jalali', plugins_url('assets/jalali-picker.css', RAVAND_FILE), array(), $version);
        wp_enqueue_script('ravand-jalali', plugins_url('assets/jalali-picker.js', RAVAND_FILE), array(), $version, true);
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
    }

    private static function import(): void
    {
        Ravand_Sync::start_import(self::range());
    }

    private static function retry(): void
    {
        Ravand_Sync::set_state(array('retry_after' => 0));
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
        echo '<div class="wrap" dir="rtl"><h1>روند — گزارش و تحلیل فروش</h1>';
        if ($notice) {
            printf('<div class="notice notice-%s"><p>%s</p></div>', esc_attr($notice[0]), esc_html($notice[1]));
        }
        if (!$connection) {
            self::form_open('connect');
            echo '<p>در داشبورد روند، «اتصال فروشگاه» را بزنید و نشانی و کد را اینجا وارد کنید.</p>';
            echo '<p><label>نشانی سرور<br><input type="url" name="server" class="regular-text" dir="ltr" required></label></p>';
            echo '<p><label>کد اتصال<br><input type="text" name="code" class="regular-text" dir="ltr" required autocomplete="off"></label></p>';
            self::range_fields();
            self::pii_field();
            submit_button('اتصال و ارسال سفارش‌ها');
            echo '</form></div>';
            return;
        }

        $state = Ravand_Sync::state();
        $counts = Ravand_Queue::counts();
        $rows = array(
            'سرور' => $connection['server'],
            'سفارش‌های در صف' => !empty($state['importing']) ? 'در حال فهرست‌کردن سفارش‌ها…' : number_format_i18n($counts['pending']),
            'سفارش‌های ناموفق' => number_format_i18n($counts['failed']),
            'آخرین ارسال موفق' => empty($state['last_success']) ? '—' : wp_date('Y/m/d H:i', $state['last_success']),
            'آخرین خطا' => ($state['last_error'] ?? '') ?: '—',
        );
        echo '<table class="widefat striped" style="max-width:40rem">';
        foreach ($rows as $label => $value) {
            printf('<tr><th>%s</th><td><bdi>%s</bdi></td></tr>', esc_html($label), esc_html($value));
        }
        echo '</table>';
        self::form_open('retry');
        submit_button('ارسال همین حالا', 'secondary');
        echo '</form><hr>';
        self::form_open('settings');
        self::pii_field();
        submit_button('ذخیره');
        echo '</form><hr><h2>ارسال دوبارهٔ سفارش‌های قبلی</h2>';
        self::form_open('import');
        self::range_fields();
        submit_button('ارسال دوباره', 'secondary');
        echo '</form><hr>';
        self::form_open('disconnect');
        echo '<p>با قطع اتصال، داده‌های ارسال‌شده در داشبورد باقی می‌ماند.</p>';
        submit_button('قطع اتصال', 'delete');
        echo '</form></div>';
    }

    private static function form_open(string $action): void
    {
        printf('<form method="post" action="%s">', esc_url(admin_url('admin-post.php')));
        printf('<input type="hidden" name="action" value="ravand_%s">', esc_attr($action));
        wp_nonce_field('ravand_' . $action);
    }

    private static function range_fields(): void
    {
        echo '<p><label>سفارش‌های قبلی<br><select name="range">'
            . '<option value="all">همهٔ سفارش‌ها</option><option value="2">دو سال اخیر</option>'
            . '<option value="1">یک سال اخیر</option><option value="custom">از تاریخ دلخواه</option></select></label> '
            . '<span class="ravand-date">تاریخ دلخواه<br><input type="hidden" name="from">'
            . '<button type="button" class="button" aria-haspopup="dialog" aria-expanded="false">انتخاب تاریخ</button></span></p>';
    }

    private static function pii_field(): void
    {
        printf(
            '<p><label><input type="checkbox" name="pii" value="1" %s> ارسال نام، موبایل، ایمیل و نشانی مشتریان</label><br>'
            . '<span class="description">خاموش‌کردن، مشخصاتِ قبلاً ارسال‌شده را هم از سرور پاک می‌کند. استان و شهر همیشه ارسال می‌شود.</span></p>',
            checked(Ravand_Sync::pii_enabled(), true, false)
        );
    }
}
