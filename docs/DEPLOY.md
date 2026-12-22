# نصب روند روی سرور (Ubuntu، داخل ایران، بدون دامنه)

وضعیت آزمون: این مراحل در GitHub Actions (خارج از ایران، با گواهی آزمایشی) اجرا شده است. روی سرور مالک (Ubuntu 26.04، ۲ گیگابایت حافظه) آینه‌ها، npm، GitHub و Let's Encrypt در دسترس بودند؛ نصب و صدور گواهی هم موفق بود.

## ۱. بررسی سرور
این دستور چیزی را تغییر نمی‌دهد. خروجی‌اش را بفرستید.

```sh
grep PRETTY /etc/os-release; nproc; free -h; df -h /
for u in https://docker.arvancloud.ir/v2/ https://docker.iranserver.com/v2/ https://registry.npmjs.org/react https://acme-v02.api.letsencrypt.org/directory https://github.com; do
  curl -s -o /dev/null -m 15 -w "%{http_code} $u\n" "$u"
done
```

برای آینه‌های Docker عدد 200 یا 401 و برای بقیه 200 یعنی در دسترس است. 000 یا 403 یعنی نیست.

## ۲. نصب Docker (سرور خالی Ubuntu)

```sh
sudo apt update && sudo apt install -y docker.io docker-compose-v2 docker-buildx git curl
echo '{ "registry-mirrors": ["https://docker.arvancloud.ir", "https://docker.iranserver.com"] }' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
```

دستور دوم فایل تنظیمات Docker را بازنویسی می‌کند؛ فقط روی سرور خالی اجرایش کنید. برای Debian دستورها فرق دارند.

اگر سرور ۲ گیگابایت حافظه یا کمتر دارد و swap ندارد، برای ساخت برنامه ۲ گیگابایت swap اضافه کنید:

```sh
sudo sh -c "fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab"
```

## ۳. نصب روند
پورت‌های ۸۰ و ۴۴۳ باید از اینترنت باز باشند.

```sh
git clone -b arena/67566814-letsvibe https://github.com/Cipher-X-Coding/LetsVibe.git
cd LetsVibe
sudo sh deploy/setup.sh IP_SERVER
```

`IP_SERVER` را با نشانی عمومی سرور عوض کنید. اگر رجیستری npm در دسترس نبود، نشانی آینه را با `sudo NPM_REGISTRY=https://... sh deploy/setup.sh IP_SERVER` بدهید.

سپس `https://IP_SERVER` را باز کنید و ثبت‌نام کنید. ثبت‌نام برای همه باز است.

اگر گواهی صادر نشد: `sudo docker compose -f deploy/compose.yml logs web`

## ۴. پشتیبان و به‌روزرسانی

```sh
cd LetsVibe
# پشتیبان پایگاه داده
sudo docker exec ravand-db-1 pg_dump -U ravand -f /tmp/ravand-backup.sql ravand
sudo docker cp ravand-db-1:/tmp/ravand-backup.sql ravand-backup.sql
ls -lh ravand-backup.sql
# به‌روزرسانی (فقط اگر حجم پشتیبان صفر نبود)
git pull && sudo sh deploy/setup.sh
```

پشتیبان روی همان سرور کافی نیست؛ یک نسخه از آن را روی رایانهٔ خودتان هم نگه دارید.

اگر نسخهٔ افزونه تغییر کرده باشد (اکنون ۰٫۳٫۰)، فایل تازه را از صفحهٔ «فروشگاه‌ها» دانلود کنید و در وردپرس از «افزونه‌ها ← افزودن ← بارگذاری» نصب کنید و «جایگزینی نسخهٔ فعلی» را بزنید. اتصال و تنظیمات می‌ماند.

فایل `deploy/.env` را هم جای امنی نگه دارید. بدون `APP_SECRET` داخل آن، فروشگاه‌ها باید دوباره متصل شوند. پشتیبان‌گیری خودکار هنوز ساخته نشده است.

## نکته دربارهٔ گواهی
گواهی نشانی IP حدود ۶ روز اعتبار دارد و خودکار تمدید می‌شود. اگر دسترسی سرور به Let's Encrypt چند روز قطع شود، گواهی منقضی می‌شود. قرارداد Let's Encrypt رعایت قوانین تحریم آمریکا را شرط کرده است؛ سازمان‌های دولتی ایران نمی‌توانند از آن استفاده کنند.
