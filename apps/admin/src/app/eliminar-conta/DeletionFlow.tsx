'use client';

import { useActionState } from 'react';
import { deletionStep, type DeletionState } from './actions';

export interface DeletionLabels {
  phone: string;
  sendCode: string;
  code: string;
  verify: string;
  creditsWarning: string;
  forfeit: string;
  driverBalance: string;
  confirmTitle: string;
  confirm: string;
  done: string;
  startAgain: string;
}

export function DeletionFlow({ labels }: { labels: DeletionLabels }) {
  const [state, action, pending] = useActionState<DeletionState, FormData>(deletionStep, { step: 'phone' });

  if (state.step === 'done') {
    return <p className="ok" role="status">{labels.done}</p>;
  }

  return (
    <form action={action} className="form">
      <input type="hidden" name="step" value={state.step} />
      {state.step === 'phone' ? (
        <>
          <label>
            {labels.phone}
            <input name="phone" type="tel" inputMode="tel" autoComplete="tel" required defaultValue={state.phone} />
          </label>
          <button type="submit" disabled={pending}>{labels.sendCode}</button>
        </>
      ) : null}

      {state.step === 'code' ? (
        <>
          <p className="muted small">{state.phone}</p>
          {state.info ? <p className="muted" role="status">{state.info}</p> : null}
          <label>
            {labels.code}
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          </label>
          <button type="submit" disabled={pending}>{labels.verify}</button>
        </>
      ) : null}

      {state.step === 'confirm' ? (
        <>
          <h2>{labels.confirmTitle}</h2>
          {state.hasDriverBalance ? <p className="error" role="alert">{labels.driverBalance}</p> : null}
          {state.creditsText ? (
            <>
              <p className="error">{labels.creditsWarning.replace('{amount}', state.creditsText)}</p>
              <label className="check-label">
                <input type="checkbox" name="forfeit" required /> {labels.forfeit}
              </label>
            </>
          ) : null}
          <button type="submit" className="danger" disabled={pending || state.hasDriverBalance}>{labels.confirm}</button>
        </>
      ) : null}

      {state.error ? <p className="error" role="alert">{state.error}</p> : null}
    </form>
  );
}
