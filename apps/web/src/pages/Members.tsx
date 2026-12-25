import { useCallback, useState } from 'react';
import { api, SECTION_LABELS, type Section, type Store, type Workspace } from '../api';
import { ask } from '../ask';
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
        <div className="chips">{(Object.keys(SECTION_LABELS) as Section[]).map((s) => (
          <label className="check" key={s}>
            <input type="checkbox" checked={value.sections.includes(s)}
              onChange={() => onChange({ ...value, sections: toggle(value.sections, s) })} />
            {SECTION_LABELS[s]}
          </label>
        ))}</div>
      </fieldset>
      <label className="check toggle">
        <span>مبلغ‌ها پنهان باشد (فقط تعدادها را ببیند)</span>
        <input type="checkbox" role="switch" checked={value.hideAmounts}
          onChange={() => onChange({ ...value, hideAmounts: !value.hideAmounts })} />
      </label>
      <fieldset>
        <legend>فروشگاه‌ها</legend>
        <div className="chips">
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
        </div>
      </fieldset>
    </>
  );
}

function MemberCard({ member, stores, path, reload, isAdmin }: {
  member: Member; stores: Store[]; path: string; reload: () => Promise<void>; isAdmin: boolean;
}) {
  const [grant, setGrant] = useState<Grant>();
  const [reset, setReset] = useState<{ link?: string; error?: string }>();
  const [failed, setFailed] = useState('');
  return (
    <div className="member">
      <div className="row">
        <span className="who-row">
          <span className="avatar" aria-hidden="true">{member.name.trim().charAt(0)}</span>
          <span>
            <b>{member.name}</b> <span className="muted" dir="ltr">{member.contact}</span>
            <span className="tags">
              {member.sections.map((x) => <span className="badge" key={x}>{SECTION_LABELS[x]}</span>)}
              <span className="badge">{member.allStores ? 'همهٔ فروشگاه‌ها' : stores.filter((x) => member.storeIds.includes(x.id)).map((x) => x.name).join('، ')}</span>
              {member.hideAmounts && <span className="badge on">مبلغ پنهان</span>}
            </span>
          </span>
        </span>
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
            try {
              setFailed('');
              if (await ask({ title: `دسترسی «${member.name}» حذف شود؟`, yes: 'حذف دسترسی', danger: true }) === null) return;
              await api(`${path}/members/${member.userId}`, 'DELETE');
              await reload();
            } catch (e) {
              setFailed((e as Error).message);
            }
          }}>حذف</button>
        </span>
      </div>
      {(reset?.error || failed) && <p className="error" role="alert">{reset?.error || failed}</p>}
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
  const [actionError, setActionError] = useState('');
  const [label, setLabel] = useState('');
  const [grant, setGrant] = useState<Grant>({ sections: ['overview'], allStores: true, storeIds: [], hideAmounts: false });
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [inviting, setInviting] = useState(false);
  const alone = data?.members.length === 0 && data.invites.length === 0;

  return (
    <>
      <div className="row head">
        <h1>کاربران و دسترسی‌ها</h1>
        {data && !alone && (
          <button type="button" className={inviting ? '' : 'primary'} aria-expanded={inviting} onClick={() => { setInviting(!inviting); setLink(''); }}>
            {inviting ? 'بستن' : '+ دعوت همکار'}
          </button>
        )}
      </div>
      {authDisabled && <p className="notice">ورود موقتاً خاموش است؛ لینک دعوت تا روشن‌شدن دوبارهٔ ورود قابل پذیرفتن نیست.</p>}
      <Status error={error} loading={!data} />
      {actionError && <p className="error" role="alert">{actionError}</p>}
      {data && (
        <>
          {(inviting || alone) && <div className="card">
            <h2>دعوت همکار</h2>
            <Form submit="ساخت لینک دعوت" onSubmit={async () => {
              const { token } = await api<{ token: string }>(`${path}/invites`, 'POST', { label, ...grant });
              setLink(`${location.origin}/invite#${token}`);
              setCopied(false);
              setInviting(true);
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
                }}><span className="copy-status">{copied && <span className="status-dot" aria-hidden="true" />}{copied ? 'کپی شد' : 'کپی لینک'}</span></button>
              </div>
            )}
          </div>}
          {data.members.length > 0 && (
            <div className="card members">
              {data.members.map((m) => (
                <MemberCard key={m.userId} member={m} stores={data.stores} path={path} reload={reload} isAdmin={isAdmin} />
              ))}
            </div>
          )}
          {data.invites.length > 0 && <h2>دعوت‌های در انتظار</h2>}
          {data.invites.map((i) => (
            <div className="card row" key={i.id}>
              <span><b>{i.label}</b> <span className="muted">تا {new Date(i.expiresAt).toLocaleDateString('fa-IR')}</span></span>
              <button type="button" className="ghost danger" onClick={async () => {
                try {
                  setActionError('');
                  await api(`${path}/invites/${i.id}`, 'DELETE');
                  setLink('');
                  await reload();
                } catch (e) {
                  setActionError((e as Error).message);
                }
              }}>لغو</button>
            </div>
          ))}
        </>
      )}
    </>
  );
}
