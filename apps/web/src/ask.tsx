import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

interface Question { title: string; text?: string; yes: string; danger?: boolean; input?: string }

function Ask({ question, done }: { question: Question; done: (answer: string | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  useEffect(() => { dialog.current!.showModal(); }, []);
  // The answer is kept until the dialog has faded out.
  const answer = useRef<string | null>(null);
  const close = (value: string | null) => { answer.current = value; dialog.current!.close(); };
  return (
    <dialog ref={dialog} className="card" onClose={() => done(answer.current)}>
      <h2>{question.title}</h2>
      {question.text && <p className="muted">{question.text}</p>}
      <form onSubmit={(e) => { e.preventDefault(); close(typed); }}>
        {question.input && (
          <label className="field"><span>{question.input}</span>
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        )}
        <div className="row start">
          <button className={question.danger ? 'primary destructive' : 'primary'}>{question.yes}</button>
          <button type="button" onClick={() => close(null)}>انصراف</button>
        </div>
      </form>
    </dialog>
  );
}

/** Replaces the browser's confirm and prompt. Resolves to what was typed ('' without a field), or null if refused. */
export function ask(question: Question): Promise<string | null> {
  return new Promise((resolve) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    root.render(<Ask question={question} done={(answer) => {
      resolve(answer);
      setTimeout(() => { root.unmount(); host.remove(); }, 250);
    }} />);
  });
}
