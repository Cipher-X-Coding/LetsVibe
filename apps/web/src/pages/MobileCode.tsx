import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, Form } from '../ui';

interface Props {
  requestPath: string;
  verifyPath: string;
  submit: string;
  onDone: () => Promise<void>;
  /** An invite link's token, and what to do once a new account has joined with it. */
  invite?: string;
  onJoined?: (workspaceId: string) => Promise<void>;
  /** Shown under the code field. */
  hint?: string;
}

/** Mobile number → code → (for new users) name. Used for login and for adding a mobile. */
export function MobileCode({ requestPath, verifyPath, submit, onDone, invite, onJoined, hint }: Props) {
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [sent, setSent] = useState<{ devCode?: string }>();
  const [needsName, setNeedsName] = useState(false);

  // The server allows a new code once a minute.
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  const request = async () => {
    setSent(await api(requestPath, 'POST', { mobile, invite }));
    setWait(60);
  };
  const [failed, setFailed] = useState('');

  if (!sent) {
    return (
      <Form submit="دریافت کد" onSubmit={request}>
        <Field label="شماره موبایل" value={mobile} onChange={(e) => setMobile(e.target.value)}
          inputMode="tel" autoComplete="tel" dir="ltr" placeholder="09123456789" required />
      </Form>
    );
  }
  return (
    <>
      <Form submit={submit} onSubmit={async () => {
        const res = await api<{ needsName?: boolean; workspaceId?: string }>(verifyPath, 'POST', { mobile, code, invite, ...(needsName ? { name } : {}) });
        if (res.needsName) setNeedsName(true);
        else if (res.workspaceId && onJoined) await onJoined(res.workspaceId);
        else await onDone();
      }}>
        {sent.devCode && <p className="notice">حالت آزمایشی (پیامک ارسال نمی‌شود). کد: <b dir="ltr">{sent.devCode}</b></p>}
        <Field label={`کد ارسال‌شده به ${mobile}`} value={code} onChange={(e) => setCode(e.target.value)}
          inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={5} autoFocus required />
        {hint && <p className="muted">{hint}</p>}
        {needsName && <Field label="نام شما" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />}
      </Form>
      {failed && <p className="error" role="alert">{failed}</p>}
      <div className="row">
        <button type="button" className="link" disabled={wait > 0} onClick={async () => {
          try {
            setFailed('');
            await request();
          } catch (e) {
            setFailed((e as Error).message);
          }
        }}>{wait > 0 ? `ارسال دوباره تا ${wait.toLocaleString('fa-IR')} ثانیه` : 'ارسال دوبارهٔ کد'}</button>
        <button type="button" className="link" onClick={() => { setSent(undefined); setNeedsName(false); setCode(''); setFailed(''); }}>تغییر شماره</button>
      </div>
    </>
  );
}
