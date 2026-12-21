import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // برای پیش‌نمایش زنده در مرورگر کاربر: روی همه اینترفیس‌ها + هاست‌های پیش‌نمایش
  server: { host: '0.0.0.0', port: 5173, allowedHosts: true },
  preview: { host: '0.0.0.0', port: 5173, allowedHosts: true },
});
