import { useCallback, useState } from 'react';
import { api } from '../api';
import { InstallButton } from '../install';
import { Field, Form, Glide, Logo, Status, ThemeToggle, useLoad } from '../ui';
import { MobileCode } from './MobileCode';

interface Options { signup: boolean; first: boolean; sms: boolean }

/** With an invite link, a new account joins the workspace as it is created. */
export function Auth({ onDone, note, invite, onJoined }: {
  onDone: () => Promise<void>; note?: string; invite?: string; onJoined?: (workspaceId: string) => Promise<void>;
}) {
  const load = useCallback(() => api<Options>('config'), []);
  const { data: options, error } = useLoad(load);
  const [method, setMethod] = useState<'email' | 'mobile'>('email');
  const [chosen, setRegister] = useState<boolean>();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const bind = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [key]: e.target.value }),
  });
  const mayRegister = !!invite || !!options?.signup;
  // A fresh installation and an invited colleague usually have no account yet.
  const register = mayRegister && (chosen ?? (!!options?.first || !!invite));

  return (
    <main className="auth">
      <div className="card">
        <Logo />
        <p className="muted">گزارش و تحلیل فروش ووکامرس</p>
        {note && <p className="notice">{note}</p>}
        <Status error={error} loading={!options} />
        {options && (
          <>
            {options.sms && (
              <Glide className="tabs">
                <button type="button" aria-pressed={method === 'email'} onClick={() => setMethod('email')}>ایمیل</button>
                <button type="button" aria-pressed={method === 'mobile'} onClick={() => setMethod('mobile')}>موبایل</button>
              </Glide>
            )}
            {method === 'mobile' ? (
              <MobileCode requestPath="auth/otp/request" verifyPath="auth/otp/verify" submit="ورود" onDone={onDone}
                invite={invite} onJoined={onJoined}
                hint={options.signup || invite ? undefined : 'کد فقط به شماره‌ای فرستاده می‌شود که در «حساب من» ثبت شده است.'} />
            ) : (
              <>
                <Form submit={register ? 'ساخت حساب' : 'ورود'} onSubmit={async () => {
                  const { name, ...login } = values;
                  if (!register) {
                    await api('auth/login', 'POST', login);
                    return onDone();
                  }
                  const made = await api<{ workspaceId?: string }>('auth/register', 'POST', { name, ...login, invite });
                  if (made.workspaceId && onJoined) return onJoined(made.workspaceId);
                  await onDone();
                }}>
                  {register && <Field label="نام" autoComplete="name" required {...bind('name')} />}
                  <Field label="ایمیل" type="email" dir="ltr" autoComplete="email" required {...bind('email')} />
                  <Field label="رمز عبور" type="password" dir="ltr" required
                    minLength={register ? 8 : undefined}
                    autoComplete={register ? 'new-password' : 'current-password'} {...bind('password')} />
                </Form>
                {mayRegister ? (
                  <button type="button" className="link" onClick={() => setRegister(!register)}>
                    {register ? 'حساب دارم؛ ورود' : 'حساب ندارم؛ ثبت‌نام'}
                  </button>
                ) : <p className="muted">حساب تازه فقط با لینک دعوت ساخته می‌شود. اگر رمزتان را فراموش کرده‌اید، از مدیر لینک بازیابی بگیرید.</p>}
              </>
            )}
          </>
        )}
        <InstallButton />
        <ThemeToggle />
      </div>
    </main>
  );
}
