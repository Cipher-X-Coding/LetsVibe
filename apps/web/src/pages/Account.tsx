import { useState } from 'react';
import { api, type Me } from '../api';
import { Field, Form, Section } from '../ui';
import { MobileCode } from './MobileCode';

export function Account({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const { user } = me;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <>
      <div className="row head"><h1>حساب من</h1></div>
      <Section title="مشخصات" hint="با این مشخصات وارد روند می‌شوید.">
        <div className="who-row">
          <span className="avatar" aria-hidden="true">{user.name.trim().charAt(0)}</span>
          <b>{user.name}</b>
        </div>
        <dl className="facts">
          <div><dt>ایمیل</dt><dd><bdi>{user.email ?? '—'}</bdi></dd></div>
          {(user.mobile || me.sms) && <div><dt>موبایل</dt><dd><bdi>{user.mobile ?? '—'}</bdi></dd></div>}
        </dl>
      </Section>
      {!user.email && (
        <Section title="ایمیل و رمز" hint="برای ورود با ایمیل، نشانی و رمز بسازید.">
          <Form submit="ذخیره" onSubmit={async () => {
            await api('me/email', 'POST', { email, password });
            await reload();
          }}>
            <Field label="ایمیل" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Field label="رمز عبور" type="password" dir="ltr" minLength={8} autoComplete="new-password"
              value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Form>
        </Section>
      )}
      {!user.mobile && me.sms && (
        <Section title="موبایل" hint="برای ورود با کد پیامکی.">
          <MobileCode requestPath="me/mobile/request" verifyPath="me/mobile/verify" submit="تأیید" onDone={reload} />
        </Section>
      )}
    </>
  );
}
