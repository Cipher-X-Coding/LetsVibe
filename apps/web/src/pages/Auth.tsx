import { useState } from 'react';
import { api } from '../api';
import { Field, Form, Logo, ThemeToggle } from '../ui';
import { MobileCode } from './MobileCode';

export function Auth({ onDone, note }: { onDone: () => Promise<void>; note?: string }) {
  const [method, setMethod] = useState<'email' | 'mobile'>('email');
  const [register, setRegister] = useState(false);
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const bind = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [key]: e.target.value }),
  });

  return (
    <main className="auth">
      <div className="card">
        <Logo />
        <p className="muted">گزارش و تحلیل فروش ووکامرس</p>
        {note && <p className="notice">{note}</p>}
        <div className="tabs">
          <button type="button" aria-pressed={method === 'email'} onClick={() => setMethod('email')}>ایمیل</button>
          <button type="button" aria-pressed={method === 'mobile'} onClick={() => setMethod('mobile')}>موبایل</button>
        </div>
        {method === 'mobile' ? (
          <MobileCode requestPath="auth/otp/request" verifyPath="auth/otp/verify" submit="ورود" onDone={onDone} />
        ) : (
          <>
            <Form submit={register ? 'ساخت حساب' : 'ورود'} onSubmit={async () => {
              const { name, ...login } = values;
              await api(register ? 'auth/register' : 'auth/login', 'POST', register ? { name, ...login } : login);
              await onDone();
            }}>
              {register && <Field label="نام" autoComplete="name" required {...bind('name')} />}
              <Field label="ایمیل" type="email" dir="ltr" autoComplete="email" required {...bind('email')} />
              <Field label="رمز عبور" type="password" dir="ltr" required
                minLength={register ? 8 : undefined}
                autoComplete={register ? 'new-password' : 'current-password'} {...bind('password')} />
            </Form>
            <button type="button" className="link" onClick={() => setRegister(!register)}>
              {register ? 'حساب دارم؛ ورود' : 'حساب ندارم؛ ثبت‌نام'}
            </button>
          </>
        )}
        <ThemeToggle />
      </div>
    </main>
  );
}
