import { useEffect, useState } from 'react';
import { api } from '../api';
import { Form, Logo, ThemeToggle } from '../ui';
import { Auth } from './Auth';

export function Invite({ token, signedIn, onDone, onAccepted }: {
  token: string; signedIn: boolean; onDone: () => Promise<void>; onAccepted: (workspaceId: string) => Promise<void>;
}) {
  const [workspace, setWorkspace] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ workspace: string }>('invites/preview', 'POST', { token })
      .then((r) => setWorkspace(r.workspace), (e: Error) => setError(e.message));
  }, [token]);

  if (!signedIn && workspace) {
    return <Auth onDone={onDone} invite={token} onJoined={onAccepted}
      note={`برای پیوستن به «${workspace}» حساب بسازید یا وارد شوید.`} />;
  }
  return (
    <main className="auth">
      <div className="card">
        <Logo />
        {error && <><p className="error">{error}</p><a href="/">بازگشت به داشبورد</a></>}
        {!error && !workspace && <p className="muted">در حال بررسی دعوت…</p>}
        {workspace && (
          <>
            <h2>دعوت به «{workspace}»</h2>
            <Form submit="پذیرفتن دعوت" onSubmit={async () => {
              const r = await api<{ workspaceId: string }>('invites/accept', 'POST', { token });
              await onAccepted(r.workspaceId);
            }}>{null}</Form>
            <a href="/">انصراف</a>
          </>
        )}
        <ThemeToggle />
      </div>
    </main>
  );
}
