'use client';

import { useActionState, type ReactNode } from 'react';
import { OneTimeSecret } from '@/components/OneTimeSecret';
import { createStaff, resetStaff, type CredentialsState } from './actions';

export interface CredsLabels {
  title: string;
  warning: string;
  name: string;
  email: string;
  password: string;
  authenticator: string;
  authenticatorHelp: string;
}

function Creds({ state, labels }: { state: CredentialsState | undefined; labels: CredsLabels }) {
  if (state?.error) return <p className="error" role="alert">{state.error}</p>;
  if (!state?.creds) return null;
  const c = state.creds;
  return (
    <OneTimeSecret
      title={labels.title}
      warning={labels.warning}
      rows={[
        { label: labels.name, value: c.name },
        { label: labels.email, value: c.email },
        { label: labels.password, value: c.password, secret: true },
      ]}
      qr={{ label: labels.authenticator, help: labels.authenticatorHelp, dataUrl: c.qrDataUrl, text: c.otpauthUri }}
    />
  );
}

/** The fields come pre-rendered from the server page; the result shows the one-time details. */
export function CreateStaffForm({ submit, labels, children }: { submit: string; labels: CredsLabels; children: ReactNode }) {
  const [state, action, pending] = useActionState<CredentialsState | undefined, FormData>(createStaff, undefined);
  return (
    <>
      <form action={action} className="rule-grid">
        {children}
        <div className="wide">
          <button type="submit" disabled={pending}>{submit}</button>
        </div>
      </form>
      <Creds state={state} labels={labels} />
    </>
  );
}

export function ResetCredentials({ staffId, submit, confirm, labels }: { staffId: string; submit: string; confirm: string; labels: CredsLabels }) {
  const [state, action, pending] = useActionState<CredentialsState | undefined, FormData>(resetStaff.bind(null, staffId), undefined);
  return (
    <>
      <form
        action={action}
        className="inline-form"
        onSubmit={(e) => {
          if (!window.confirm(confirm)) e.preventDefault();
        }}
      >
        <button type="submit" className="secondary-inline" disabled={pending}>{submit}</button>
      </form>
      <Creds state={state} labels={labels} />
    </>
  );
}
