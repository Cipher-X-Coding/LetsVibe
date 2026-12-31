import '@fontsource-variable/vazirmatn';
import './styles.css';
import { Fragment, StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, ApiError, type Me, type Section } from './api';
import { holdToCopy } from './copy';
import { chime, notice } from './celebrate';
import { Account } from './pages/Account';
import { Auth } from './pages/Auth';
import { BreakdownPage } from './pages/Breakdown';
import { FollowupsPage } from './pages/Followups';
import { StockPage } from './pages/Stock';
import { DiscountPage } from './pages/Discount';
import { CustomersPage } from './pages/Customers';
import { AccountingPage } from './pages/Accounting';
import { CashPage } from './pages/Cash';
import { ProfitPage } from './pages/Profit';
import { Dashboard } from './pages/Dashboard';
import { OrderDisplay } from './pages/Display';
import { Invite } from './pages/Invite';
import { Members } from './pages/Members';
import { NotificationsPage } from './pages/Notifications';
import { forgetDevice } from './push';
import { QuickEntry } from './quick';
import { Reset } from './pages/Reset';
import { ServerPage } from './pages/Server';
import { Search, SearchItemPage, type PageLink } from './Search';
import { Stores, StorePageSettings } from './pages/Stores';
import { SummaryPage } from './pages/Summary';
import { TimePage } from './pages/Time';
import { Icon, type IconName } from './icons';
import { InstallButton } from './install';
import { togglePrivacy, usePrivacy } from './privacy';
import { PullToRefresh } from './pull';
import { applyTheme, Glide, Loader, Logo, Popover, Select, ThemeToggle } from './ui';

let saved: string | null = null;
try { saved = localStorage.getItem('theme'); } catch { /* storage may be blocked in an iframe */ }
applyTheme(saved ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
// Absent over plain HTTP; a browser may also refuse it, and the site works without it.
void navigator.serviceWorker?.register('/sw.js').catch(() => {});
navigator.serviceWorker?.addEventListener('message', (event) => {
  if (event.data?.type !== 'ravand-notification') return;
  const message = event.data.message as { sound?: 'purchase' | 'system' } | undefined;
  if (message?.sound === 'purchase') chime();
  else notice();
});
holdToCopy();

// The side the page comes in from, following the order of the menu: further along comes from the left.
let shownPage = { path: '', from: undefined as 'left' | 'right' | undefined };
function slide(path: string, order: string[]) {
  if (path !== shownPage.path) {
    const at = (p: string) => order.indexOf(`/${p.split('/')[1]}`);
    shownPage = { path, from: shownPage.path ? (at(path) >= at(shownPage.path) ? 'left' : 'right') : undefined };
  }
  return shownPage.from;
}

function App() {
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [searching, setSearching] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const hidden = usePrivacy();

  const reload = useCallback(async () => {
    try {
      setMe(await api<Me>('auth/me'));
      setError('');
    } catch (e) {
      if ((e as ApiError).status === 401) setMe(null);
      else setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (location.pathname === '/reset') return <Reset token={location.hash.slice(1)} />;
  if (error) return <main className="auth"><p className="error">{error}</p></main>;
  if (me === undefined) return <main className="auth"><Loader /></main>;
  if (location.pathname === '/invite') {
    return <Invite token={location.hash.slice(1)} signedIn={!!me} onDone={reload}
      onAccepted={async (id) => { await reload(); setSelected(id); navigate('/stores'); }} />;
  }
  if (!me) return <Auth onDone={reload} />;

  const workspace = me.workspaces.find((w) => w.id === selected) ?? me.workspaces[0]!;
  const can = (section: Section) => workspace.role === 'owner' || workspace.sections.includes(section);
  const dashboard = can('overview');
  // The TV display is intentionally outside the normal sidebar and top bar.
  if ((location.pathname === '/display' || location.pathname === '/display/') && dashboard) {
    const displayWorkspaces = me.workspaces.filter((item) => item.role === 'owner' || item.sections.includes('overview'));
    return <OrderDisplay key={workspace.id} workspace={workspace} workspaces={displayWorkspaces} onWorkspaceChange={setSelected} />;
  }
  // Profit is money throughout, so hidden amounts hide the page.
  const profit = can('profit') && !workspace.hideAmounts;
  const home = dashboard ? '/' : can('breakdown') ? '/breakdown' : can('time') ? '/time' : profit ? '/profit' : '/stores';
  // Four groups: the sales figures, the money, things to act on, and what is set up once.
  type Item = [string, string, IconName];
  const items = (list: (false | Item)[]) => list.filter(Boolean) as Item[];
  const sales = items([
    dashboard && ['/', 'داشبورد', 'dashboard'],
    dashboard && ['/display', 'نمایش تی‌وی', 'tv'],
    can('breakdown') && ['/breakdown', 'تفکیک فروش', 'breakdown'],
    can('breakdown') && ['/customers', 'مشتریان', 'customers'],
    can('time') && ['/time', 'تحلیل زمانی', 'time'],
  ]);
  const finance = items([
    profit && ['/profit', 'سود', 'profit'],
    profit && ['/cash', 'موجودی نقدی', 'cash'],
    profit && ['/accounting', 'حسابداری', 'accounting'],
  ]);
  const work = items([
    can('lookup') && ['/followups', 'پیگیری سفارش‌ها', 'followups'],
    can('breakdown') && ['/stock', 'موجودی', 'stock'],
    profit && ['/discount', 'ماشین‌حساب تخفیف', 'discount'],
  ]);
  const manage = items([
    ['/stores', 'فروشگاه‌ها', 'stores'],
    ['/notifications', 'اعلان‌ها', 'bell'],
    workspace.role === 'owner' && ['/members', 'کاربران و دسترسی‌ها', 'members'],
    me.isAdmin && ['/server', 'پشتیبان‌ها', 'server'],
    !me.authDisabled && ['/account', 'حساب من', 'account'],
  ]);
  const groups = [['فروش', sales], ['مالی', finance], ['کارها', work], ['تنظیمات', manage]] as const;
  const menu = groups.flatMap(([, list]) => list);
  // Pages are found by the search too, also by the words for what is on them.
  const words: Record<string, string> = {
    '/': 'فروش سفارش درآمد نمودار خلاصه', '/display': 'تی‌وی مانیتور تمام‌صفحه سفارش زنده انیمیشن', '/breakdown': 'محصول رنگ سایز دسته استان شهر درگاه ارسال کوپن مرجوعی تخفیف اکسل اینستاگرام گوگل تبلیغ منبع از کجا',
    '/profit': 'قیمت خرید حاشیه کارمزد', '/accounting': 'گزارش سود و زیان ترازنامه گردش نقد طلب بدهی تأمین‌کننده طرف حساب مالیات ارزش افزوده انبار تطبیق درگاه دفتر تراکنش اکسل حسابدار', '/cash': 'کارت حساب پول تسویه درگاه هزینه خرید سود خالص چک سررسید', '/customers': 'مشتری بازگشت وفاداری مرجوعی پردردسر وقت خرید', '/discount': 'تخفیف کمپین قیمت سود حراج', '/stock': 'انبار تمام ناموجود اتمام سرعت فروش محموله ورود راکد پیشنهاد خرید سفارش', '/followups': 'سفارش ناموفق لغو پرداخت تماس رهاشده سبد معطل ارسال نتیجه پیگیری', '/time': 'ساعت روز هفته مناسبت',
    '/notifications': 'اعلان نوتیفیکیشن خبر هشدار گوشی',
    '/stores': 'تنظیمات اتصال افزونه کارمزد دسته‌بندی درگاه وضعیت واحد پول', '/members': 'کارمند دسترسی دعوت',
    '/server': 'پشتیبان بکاپ سرور', '/account': 'رمز موبایل ورود',
  };
  const pages: PageLink[] = menu.map(([to, label, icon]) => ({ to, label, icon, words: words[to] ?? '' }));
  const finder = (
    <button type="button" className="finder" aria-label="جست‌وجو" aria-haspopup="dialog" aria-expanded={searching}
      title="جست‌وجو (Ctrl K)" onClick={() => setSearching(true)}>
      <Icon name="search" /><span>جست‌وجو</span><kbd>Ctrl K</kbd>
    </button>
  );
  // A phone's bar has room for four; stores are set up once, so they are there only when little else is.
  // Profit keeps its place in the bar, ahead of the pages listed above it in the menu.
  const first = ['/', '/breakdown', '/profit', '/customers'];
  const rank = ([to]: Item) => (first.indexOf(to) + 1 || first.length + 1);
  const used = [...sales, ...finance, ...work].sort((a, b) => rank(a) - rank(b));
  const daily = used.length >= 4 ? used.slice(0, 4) : [...used, manage[0]!];
  const links = (list: Item[], onClick?: () => void) => list.map(([to, label, icon]) => (
    // Tapping the page one is already on goes back to its top.
    <NavLink key={to} to={to} end={to === '/'} onClick={() => {
      if (to === location.pathname) window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      onClick?.();
    }}><Icon name={icon} /><span>{label}</span></NavLink>
  ));
  const grouped = (shown: (item: Item) => boolean, onClick?: () => void) => groups.map(([title, list]) => {
    const rest = list.filter(shown);
    return rest.length > 0 && <Fragment key={title}><span className="heading">{title}</span>{links(rest, onClick)}</Fragment>;
  });
  const chooser = me.workspaces.length > 1 && (
    <Select label="فضای کاری" value={workspace.id} onChange={setSelected}
      options={me.workspaces.map((w) => [w.id, w.name] as const)} />
  );
  const eye = (
    <button type="button" className="ghost privacy" aria-pressed={hidden} aria-label="پنهان‌کردن مبلغ‌ها" title="پنهان‌کردن مبلغ‌ها" onClick={togglePrivacy}>
      <Icon name={hidden ? 'eyeOff' : 'eye'} />
      <span>{hidden ? 'نمایش مبلغ‌ها' : 'پنهان‌کردن مبلغ‌ها'}</span>
    </button>
  );
  const session = (
    <>
      <ThemeToggle />
      {!me.authDisabled && (
        <button type="button" className="ghost" onClick={async () => {
          await forgetDevice().catch(() => {});
          await api('auth/logout', 'POST');
          setSelected('');
          setMe(null);
        }} title="خروج از حساب"><Icon name="logout" /><span>خروج از حساب</span></button>
      )}
    </>
  );
  return (
    <div className="shell">
      <aside>
        <Logo />
        {chooser}
        <div className="side-actions" role="group" aria-label="ابزارهای سریع">
          {finder}
          {profit && <QuickEntry key={workspace.id} workspace={workspace} className="finder quick-side" />}
        </div>
        <Glide as="nav" aria-label="بخش‌ها">
          {grouped(() => true)}
        </Glide>
        <div className="bottom">
          <span className="who"><b>{me.user.name}</b><span className="muted">{workspace.name}</span></span>
          {/* Small switches, side by side; each is named when pointed at. */}
          <div className="tools">
            <InstallButton />
            {eye}
            {session}
          </div>
        </div>
      </aside>
      <header className="topbar">
        <Logo />
        {chooser}
        {finder}
        {eye}
        <InstallButton />
      </header>
      <Glide as="nav" className="tabbar" aria-label="بخش‌ها">
        {links(daily)}
        <Popover key={location.pathname} icon="more" label="بیشتر" title="بیشتر"
          className={`end ${menu.some((item) => !daily.includes(item) && item[0] === `/${location.pathname.split('/')[1]}`) ? 'active' : ''}`}>
          {(close) => <div className="options menu">{grouped((item) => !daily.includes(item), close)}{session}</div>}
        </Popover>
      </Glide>
      {profit && <QuickEntry key={`quick-${workspace.id}`} workspace={workspace} className="primary fab" />}
      <PullToRefresh />
      <Search key={`search-${workspace.id}`} workspace={workspace} pages={pages} open={searching} setOpen={setSearching} />
      <main key={workspace.id}>
        <div className="page" data-from={slide(location.pathname, menu.map(([to]) => to))} key={location.pathname}>
        <Routes>
          {dashboard && <Route path="/" element={<Dashboard workspace={workspace} />} />}
          {can('breakdown') && <Route path="/breakdown" element={<BreakdownPage workspace={workspace} />} />}
          {can('export') && can('overview') && <Route path="/summary" element={<SummaryPage workspace={workspace} />} />}
          {can('breakdown') && <Route path="/customers" element={<CustomersPage workspace={workspace} />} />}
          {can('lookup') && <Route path="/followups" element={<FollowupsPage workspace={workspace} />} />}
          {(can('breakdown') || can('lookup')) && <Route path="/search/:kind/:store/:id" element={<SearchItemPage workspace={workspace} />} />}
          {can('breakdown') && <Route path="/stock" element={<StockPage workspace={workspace} />} />}
          {profit && <Route path="/discount" element={<DiscountPage workspace={workspace} />} />}
          {profit && <Route path="/profit" element={<ProfitPage workspace={workspace} />} />}
          {profit && <Route path="/cash" element={<CashPage workspace={workspace} />} />}
          {profit && <Route path="/accounting" element={<AccountingPage workspace={workspace} />} />}
          {can('time') && <Route path="/time" element={<TimePage workspace={workspace} />} />}
          <Route path="/notifications" element={<NotificationsPage workspace={workspace} />} />
          <Route path="/stores" element={<Stores workspace={workspace} />} />
          {workspace.role === 'owner' && <Route path="/stores/:sid" element={<StorePageSettings workspace={workspace} />} />}
          {workspace.role === 'owner' && <Route path="/members" element={<Members workspace={workspace} authDisabled={me.authDisabled} isAdmin={me.isAdmin} />} />}
          {me.isAdmin && <Route path="/server" element={<ServerPage />} />}
          {!me.authDisabled && <Route path="/account" element={<Account me={me} reload={reload} />} />}
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>,
);
