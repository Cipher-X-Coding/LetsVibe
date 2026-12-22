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
git clone https://github.com/Cipher-X-Coding/LetsVibe.git
cd LetsVibe
sudo sh deploy/setup.sh IP_SERVER
```

`IP_SERVER` را با نشانی عمومی سرور عوض کنید. اگر رجیستری npm در دسترس نبود، نشانی آینه را با `sudo NPM_REGISTRY=https://... sh deploy/setup.sh IP_SERVER` بدهید.

سپس `https://IP_SERVER` را باز کنید و **بلافاصله** ثبت‌نام کنید: اولین حساب، مدیر سرور است و بعد از آن ثبت‌نام بسته می‌شود. همکاران با لینک دعوت (از «کاربران و دسترسی‌ها») حساب می‌سازند.

اگر گواهی صادر نشد: `sudo docker compose -f deploy/compose.yml logs web`

## ۴. به‌روزرسانی

```sh
cd LetsVibe
git pull && sudo sh deploy/setup.sh
```

اگر سرور از شاخهٔ قدیمی `arena/67566814-letsvibe` نصب شده است، فقط یک بار پیش از آن `git fetch && git checkout main` را بزنید.

`setup.sh` پیش از هر به‌روزرسانی خودش پشتیبان می‌گیرد و اگر پشتیبان ساخته نشود، ادامه نمی‌دهد.

اگر نسخهٔ افزونه تغییر کرده باشد (اکنون ۰٫۴٫۰)، فایل تازه را از صفحهٔ «فروشگاه‌ها» دانلود کنید و در وردپرس از «افزونه‌ها ← افزودن ← بارگذاری» نصب کنید و «جایگزینی نسخهٔ فعلی» را بزنید. اتصال و تنظیمات می‌ماند.

## ۵. پشتیبان و بازیابی

هر روز یک پشتیبان روی سرور گرفته می‌شود و ۱۴ نسخهٔ آخر می‌ماند. مدیر سرور از «پشتیبان‌ها» در پنل دانلودشان می‌کند. یک نسخه را بیرون از سرور نگه دارید؛ این فایل داده‌های مشتریان را هم دارد.

فایل `deploy/.env` در پشتیبان نیست؛ آن را جداگانه و امن نگه دارید. بدون `APP_SECRET` داخل آن، فروشگاه‌ها باید دوباره متصل شوند.

بازیابی (**همهٔ دادهٔ فعلی با محتوای فایل جایگزین می‌شود**):

```sh
sudo sh deploy/restore.sh مسیر-فایل.dump
```

## ۶. رمز فراموش‌شده

مدیر سرور در «کاربران و دسترسی‌ها» برای هر همکار «لینک بازیابی رمز» می‌سازد. برای رمز خود مدیر، یا دیدن همهٔ حساب‌ها، روی سرور:

```sh
sudo sh deploy/admin.sh users
sudo sh deploy/admin.sh reset you@example.com
```

## ۷. ورود با موبایل (SMS.ir)

۱. در پنل SMS.ir، بخش «ارسال سریع»، یک قالب بسازید؛ مثلاً `کد ورود روند: #CODE#` و منتظر تأیید آن بمانید. «شناسهٔ قالب» را بردارید.
۲. در بخش «برنامه‌نویسان» یک کلید API بسازید.
۳. روی سرور، در پوشهٔ پروژه:

```sh
sudo sh deploy/sms.sh
sudo sh deploy/admin.sh sms-test 09xxxxxxxxx
```

دستور اول کلید، شناسهٔ قالب و نام متغیر (اینجا `CODE`) را می‌پرسد. کلید فقط در `deploy/.env` همان سرور ذخیره می‌شود؛ آن را جای دیگری نفرستید. دستور دوم کد آزمایشی ۱۲۳۴۵ را می‌فرستد.

۴. هر کاربر یک بار با ایمیل وارد شود و در «حساب من» شماره‌اش را ثبت کند؛ از آن پس می‌تواند در صفحهٔ ورود «موبایل» را انتخاب کند. همکار تازه با لینک دعوت می‌تواند مستقیم با موبایل حساب بسازد.

تا ثبت‌نام بسته است، برای شماره‌ای که حساب یا دعوت ندارد پیامکی فرستاده نمی‌شود. خاموش‌کردن: `sudo sh deploy/sms.sh off`. خطای ارسال در `sudo docker compose -f deploy/compose.yml logs api` دیده می‌شود.

## نکته دربارهٔ گواهی
گواهی نشانی IP حدود ۶ روز اعتبار دارد و خودکار تمدید می‌شود. اگر دسترسی سرور به Let's Encrypt چند روز قطع شود، گواهی منقضی می‌شود. قرارداد Let's Encrypt رعایت قوانین تحریم آمریکا را شرط کرده است؛ سازمان‌های دولتی ایران نمی‌توانند از آن استفاده کنند.
