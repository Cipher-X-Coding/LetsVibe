import { useState } from 'react';
import { api } from '../api';
import { Field, Form, Logo, ThemeToggle } from '../ui';

export function Reset({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  return (
    <main className="auth">
      <div className="card">
        <Logo />
        <h2>رمز عبور تازه</h2>
        {done ? (
          <>
            <p className="notice" role="status">رمز عوض شد. همهٔ نشست‌های قبلی بسته شدند.</p>
            <a href="/">ورود</a>
          </>
        ) : (
          <Form submit="ذخیرهٔ رمز" onSubmit={async () => {
            await api('auth/reset', 'POST', { token, password });
            setDone(true);
          }}>
            <Field label="رمز عبور تازه (حداقل ۸ نویسه)" type="password" dir="ltr" minLength={8} autoComplete="new-password"
              value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Form>
        )}
        <ThemeToggle />
      </div>
    </main>
  );
}
