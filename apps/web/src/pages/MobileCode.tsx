import { useState } from 'react';
import { api } from '../api';
import { Field, Form } from '../ui';

interface Props {
  requestPath: string;
  verifyPath: string;
  submit: string;
  onDone: () => Promise<void>;
}

/** Mobile number → code → (for new users) name. Used for login and for adding a mobile. */
export function MobileCode({ requestPath, verifyPath, submit, onDone }: Props) {
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [sent, setSent] = useState<{ devCode?: string }>();
  const [needsName, setNeedsName] = useState(false);

  if (!sent) {
    return (
      <Form submit="دریافت کد" onSubmit={async () => setSent(await api(requestPath, 'POST', { mobile }))}>
        <Field label="شماره موبایل" value={mobile} onChange={(e) => setMobile(e.target.value)}
          inputMode="tel" autoComplete="tel" dir="ltr" placeholder="09123456789" required />
      </Form>
    );
  }
  return (
    <>
      <Form submit={submit} onSubmit={async () => {
        const res = await api<{ needsName?: boolean }>(verifyPath, 'POST', { mobile, code, ...(needsName ? { name } : {}) });
        if (res.needsName) setNeedsName(true);
        else await onDone();
      }}>
        {sent.devCode && <p className="notice">حالت آزمایشی (پیامک ارسال نمی‌شود). کد: <b dir="ltr">{sent.devCode}</b></p>}
        <Field label={`کد ارسال‌شده به ${mobile}`} value={code} onChange={(e) => setCode(e.target.value)}
          inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={5} required />
        {needsName && <Field label="نام شما" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />}
      </Form>
      <button type="button" className="link" onClick={() => { setSent(undefined); setNeedsName(false); setCode(''); }}>
        تغییر شماره یا ارسال دوباره
      </button>
    </>
  );
}
