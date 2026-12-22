import { useState } from 'react';
import { api, type Me } from '../api';
import { Field, Form } from '../ui';
import { MobileCode } from './MobileCode';

export function Account({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const { user } = me;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <>
      <h1>حساب من</h1>
      <div className="card">
        <p><span className="muted">نام: </span>{user.name}</p>
        <p><span className="muted">ایمیل: </span><bdi>{user.email ?? '—'}</bdi></p>
        {(user.mobile || me.sms) && <p><span className="muted">موبایل: </span><bdi>{user.mobile ?? '—'}</bdi></p>}
      </div>
      {!user.email && (
        <div className="card">
          <h2>افزودن ایمیل و رمز</h2>
          <Form submit="ذخیره" onSubmit={async () => {
            await api('me/email', 'POST', { email, password });
            await reload();
          }}>
            <Field label="ایمیل" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Field label="رمز عبور" type="password" dir="ltr" minLength={8} autoComplete="new-password"
              value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Form>
        </div>
      )}
      {!user.mobile && me.sms && (
        <div className="card">
          <h2>افزودن موبایل</h2>
          <MobileCode requestPath="me/mobile/request" verifyPath="me/mobile/verify" submit="تأیید" onDone={reload} />
        </div>
      )}
    </>
  );
}
