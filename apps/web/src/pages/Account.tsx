import { useState } from 'react';
import { api, type Me } from '../api';
import { Field, Form, Section } from '../ui';
import { MobileCode } from './MobileCode';

export function Account({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const { user } = me;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [changed, setChanged] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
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
      {user.email && !me.authDisabled && (
        <Section title="تغییر رمز" hint="دستگاه‌های دیگر خارج می‌شوند.">
          <Form submit="تغییر رمز" onSubmit={async () => {
            setChanged(false);
            if (next !== repeat) throw new Error('رمز تازه و تکرار آن یکی نیست');
            await api('me/password', 'POST', { current, password: next });
            setCurrent(''); setNext(''); setRepeat('');
            setChanged(true);
          }}>
            {/* Lets password managers know which account the new password belongs to. */}
            <input type="text" autoComplete="username" value={user.email} readOnly hidden />
            <Field label="رمز فعلی" type="password" dir="ltr" autoComplete="current-password"
              value={current} onChange={(e) => setCurrent(e.target.value)} required />
            <Field label="رمز تازه (حداقل ۸ نویسه)" type="password" dir="ltr" minLength={8} autoComplete="new-password"
              value={next} onChange={(e) => setNext(e.target.value)} required />
            <Field label="تکرار رمز تازه" type="password" dir="ltr" minLength={8} autoComplete="new-password"
              value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
          </Form>
          {changed && <p className="notice" role="status">رمز تغییر کرد.</p>}
        </Section>
      )}
      {!me.authDisabled && (
        <Section title="دستگاه‌های دیگر" hint="اگر جایی وارد مانده‌اید یا گوشی‌تان گم شده است.">
          <Form submit="خروج از دستگاه‌های دیگر" onSubmit={async () => {
            setSignedOut(false);
            await api('me/sessions/end-others', 'POST');
            setSignedOut(true);
          }}>{null}</Form>
          {signedOut && <p className="notice" role="status">از همهٔ دستگاه‌های دیگر خارج شدید.</p>}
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
