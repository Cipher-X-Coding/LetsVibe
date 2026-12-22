import { useCallback, useState } from 'react';
import { api, SECTION_LABELS, type Section, type Store, type Workspace } from '../api';
import { Field, Form, Status, useLoad } from '../ui';

interface Grant { sections: Section[]; allStores: boolean; storeIds: string[]; hideAmounts: boolean }
interface Member extends Grant { userId: string; name: string; contact: string }
interface Invite { id: string; label: string; expiresAt: string }

const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

function GrantFields({ value, stores, onChange }: { value: Grant; stores: Store[]; onChange: (g: Grant) => void }) {
  return (
    <>
      <fieldset>
        <legend>بخش‌های قابل مشاهده</legend>
        {(Object.keys(SECTION_LABELS) as Section[]).map((s) => (
          <label className="check" key={s}>
            <input type="checkbox" checked={value.sections.includes(s)}
              onChange={() => onChange({ ...value, sections: toggle(value.sections, s) })} />
            {SECTION_LABELS[s]}
          </label>
        ))}
      </fieldset>
      <label className="check">
        <input type="checkbox" checked={value.hideAmounts}
          onChange={() => onChange({ ...value, hideAmounts: !value.hideAmounts })} />
        مبلغ‌ها پنهان باشد (فقط تعدادها را ببیند)
      </label>
      <fieldset>
        <legend>فروشگاه‌ها</legend>
        <label className="check">
          <input type="checkbox" checked={value.allStores}
            onChange={() => onChange({ ...value, allStores: !value.allStores })} />
          همهٔ فروشگاه‌ها (حتی فروشگاه‌هایی که بعداً اضافه می‌شوند)
        </label>
        {!value.allStores && stores.map((s) => (
          <label className="check" key={s.id}>
            <input type="checkbox" checked={value.storeIds.includes(s.id)}
              onChange={() => onChange({ ...value, storeIds: toggle(value.storeIds, s.id) })} />
            {s.name}
          </label>
        ))}
      </fieldset>
    </>
  );
}

function MemberCard({ member, stores, path, reload, isAdmin }: {
  member: Member; stores: Store[]; path: string; reload: () => Promise<void>; isAdmin: boolean;
}) {
  const [grant, setGrant] = useState<Grant>();
  const [reset, setReset] = useState<{ link?: string; error?: string }>();
  return (
    <div className="card">
      <div className="row">
        <span><b>{member.name}</b> <span className="muted" dir="ltr">{member.contact}</span></span>
        <span>
          {isAdmin && (
            <button type="button" className="ghost" onClick={async () => {
              try {
                const { token } = await api<{ token: string }>(`users/${member.userId}/reset-link`, 'POST');
                setReset({ link: `${location.origin}/reset#${token}` });
              } catch (e) {
                setReset({ error: (e as Error).message });
              }
            }}>لینک بازیابی رمز</button>
          )}
          <button type="button" className="ghost" onClick={() => setGrant(grant ? undefined : member)}>
            {grant ? 'بستن' : 'ویرایش دسترسی'}
          </button>
          <button type="button" className="ghost danger" onClick={async () => {
            if (!confirm(`دسترسی «${member.name}» حذف شود؟`)) return;
            await api(`${path}/members/${member.userId}`, 'DELETE');
            await reload();
          }}>حذف</button>
        </span>
      </div>
      {reset?.error && <p className="error" role="alert">{reset.error}</p>}
      {reset?.link && (
        <div className="notice">
          <p>این لینک را فقط به خود «{member.name}» بدهید. یک‌بارمصرف است و ۲۴ ساعت اعتبار دارد.</p>
          <input readOnly value={reset.link} dir="ltr" aria-label="لینک بازیابی" onFocus={(e) => e.target.select()} />
        </div>
      )}
      {grant && (
        <Form submit="ذخیره" onSubmit={async () => {
          const { sections, allStores, storeIds, hideAmounts } = grant;
          await api(`${path}/members/${member.userId}`, 'PATCH', { sections, allStores, storeIds, hideAmounts });
          await reload();
          setGrant(undefined);
        }}>
          <GrantFields value={grant} stores={stores} onChange={setGrant} />
        </Form>
      )}
    </div>
  );
}

export function Members({ workspace, authDisabled, isAdmin }: { workspace: Workspace; authDisabled: boolean; isAdmin: boolean }) {
  const path = `workspaces/${workspace.id}`;
  const load = useCallback(async () => {
    const [members, invites, stores] = await Promise.all([
      api<Member[]>(`${path}/members`), api<Invite[]>(`${path}/invites`), api<Store[]>(`${path}/stores`),
    ]);
    return { members, invites, stores };
  }, [path]);
  const { data, error, reload } = useLoad(load);
  const [label, setLabel] = useState('');
  const [grant, setGrant] = useState<Grant>({ sections: ['overview'], allStores: true, storeIds: [], hideAmounts: false });
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);

  return (
    <>
      <h1>کاربران و دسترسی‌ها</h1>
      {authDisabled && <p className="notice">ورود موقتاً خاموش است؛ لینک دعوت تا روشن‌شدن دوبارهٔ ورود قابل پذیرفتن نیست.</p>}
      <Status error={error} loading={!data} />
      {data && (
        <>
          {data.members.map((m) => (
            <MemberCard key={m.userId} member={m} stores={data.stores} path={path} reload={reload} isAdmin={isAdmin} />
          ))}
          <div className="card">
            <h2>دعوت همکار</h2>
            <Form submit="ساخت لینک دعوت" onSubmit={async () => {
              const { token } = await api<{ token: string }>(`${path}/invites`, 'POST', { label, ...grant });
              setLink(`${location.origin}/invite#${token}`);
              setCopied(false);
              setLabel('');
              await reload();
            }}>
              <Field label="نام یا سمت همکار" value={label} onChange={(e) => setLabel(e.target.value)} required />
              <GrantFields value={grant} stores={data.stores} onChange={setGrant} />
            </Form>
            {link && (
              <div className="notice">
                <p>این لینک فقط یک‌بار نمایش داده می‌شود، یک‌بارمصرف است و ۷ روز اعتبار دارد.</p>
                <input readOnly value={link} dir="ltr" aria-label="لینک دعوت" onFocus={(e) => e.target.select()} />
                <button type="button" className="ghost" onClick={async () => {
                  try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
                }}>{copied ? 'کپی شد ✓' : 'کپی لینک'}</button>
              </div>
            )}
          </div>
          {data.invites.length > 0 && <h2>دعوت‌های در انتظار</h2>}
          {data.invites.map((i) => (
            <div className="card row" key={i.id}>
              <span><b>{i.label}</b> <span className="muted">تا {new Date(i.expiresAt).toLocaleDateString('fa-IR')}</span></span>
              <button type="button" className="ghost danger" onClick={async () => {
                await api(`${path}/invites/${i.id}`, 'DELETE');
                setLink('');
                await reload();
              }}>لغو</button>
            </div>
          ))}
        </>
      )}
    </>
  );
}
