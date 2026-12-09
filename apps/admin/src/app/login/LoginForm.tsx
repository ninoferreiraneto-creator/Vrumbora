'use client';

import { useActionState } from 'react';
import { login, type LoginState } from '../actions';

export interface LoginLabels {
  email: string;
  password: string;
  totp: string;
  signIn: string;
}

export function LoginForm({ labels }: { labels: LoginLabels }) {
  const [state, action, pending] = useActionState<LoginState | undefined, FormData>(login, undefined);
  return (
    <form action={action} className="form" noValidate>
      <label>
        {labels.email}
        <input name="email" type="email" autoComplete="username" required defaultValue={state?.email} />
      </label>
      <label>
        {labels.password}
        <input name="password" type="password" autoComplete="current-password" required minLength={12} />
      </label>
      <label>
        {labels.totp}
        <input
          name="totp"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
        />
      </label>
      {state?.error ? (
        <p role="alert" className="error">
          {state.error}
        </p>
      ) : null}
      <button type="submit" disabled={pending}>
        {pending ? '…' : labels.signIn}
      </button>
    </form>
  );
}
