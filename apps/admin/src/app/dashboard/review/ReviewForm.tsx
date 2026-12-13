'use client';

import { useActionState } from 'react';
import { OneTimeSecret } from '@/components/OneTimeSecret';
import { createReviewAccess, type ReviewState } from './actions';

export interface ReviewLabels {
  phone: string;
  label: string;
  labelPlaceholder: string;
  days: string;
  create: string;
  codeTitle: string;
  codeWarning: string;
  code: string;
}

export function ReviewForm({ labels }: { labels: ReviewLabels }) {
  const [state, action, pending] = useActionState<ReviewState | undefined, FormData>(createReviewAccess, undefined);
  return (
    <>
      <form action={action} className="rule-grid">
        <label>
          {labels.phone}
          <input name="phone" type="tel" required inputMode="tel" autoComplete="off" placeholder="+244 9xx xxx xxx" />
        </label>
        <label>
          {labels.label}
          <input name="label" required minLength={2} maxLength={80} placeholder={labels.labelPlaceholder} />
        </label>
        <label>
          {labels.days}
          <input name="days" type="number" min={1} max={90} defaultValue={30} required />
        </label>
        <div className="wide">
          <button type="submit" disabled={pending}>{labels.create}</button>
        </div>
      </form>
      {state?.error ? <p className="error" role="alert">{state.error}</p> : null}
      {state?.created ? (
        <OneTimeSecret
          title={labels.codeTitle}
          warning={labels.codeWarning}
          rows={[
            { label: labels.label, value: state.created.label },
            { label: labels.phone, value: state.created.phone },
            { label: labels.code, value: state.created.code, secret: true },
          ]}
        />
      ) : null}
    </>
  );
}
