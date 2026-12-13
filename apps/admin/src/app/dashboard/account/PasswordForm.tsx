'use client';

import { useActionState } from 'react';
import { changePassword, type PasswordState } from './actions';

export function PasswordForm({ labels }: { labels: { current: string; next: string; repeat: string; submit: string } }) {
  const [state, action, pending] = useActionState<PasswordState | undefined, FormData>(changePassword, undefined);
  return (
    <form action={action} className="stack-form">
      <label>
        {labels.current}
        <input name="current" type="password" autoComplete="current-password" required />
      </label>
      <label>
        {labels.next}
        <input name="next" type="password" autoComplete="new-password" required minLength={12} />
      </label>
      <label>
        {labels.repeat}
        <input name="repeat" type="password" autoComplete="new-password" required minLength={12} />
      </label>
      {state?.error ? <p className="error" role="alert">{state.error}</p> : null}
      <button type="submit" disabled={pending}>{labels.submit}</button>
    </form>
  );
}
