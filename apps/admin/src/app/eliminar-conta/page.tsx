import type { Metadata } from 'next';
import { t } from '@/lib/session';
import { DeletionFlow } from './DeletionFlow';

export const metadata: Metadata = { robots: { index: true, follow: false } };

/** Public page linked from the app stores: delete an account without the app. */
export default async function DeleteAccountPage() {
  return (
    <main className="auth-page">
      <div className="card" style={{ maxWidth: 520 }}>
        <p className="brand">VRUMBORA</p>
        <h1>{await t('webDeletion.title')}</h1>
        <p>{await t('webDeletion.intro')}</p>
        <p className="muted small">{await t('webDeletion.whatHappens')}</p>
        <DeletionFlow
          labels={{
            phone: await t('webDeletion.phone'),
            sendCode: await t('webDeletion.sendCode'),
            code: await t('webDeletion.code'),
            verify: await t('webDeletion.verify'),
            creditsWarning: await t('webDeletion.creditsWarning'),
            forfeit: await t('webDeletion.forfeit'),
            driverBalance: await t('webDeletion.driverBalance'),
            confirmTitle: await t('webDeletion.confirmTitle'),
            confirm: await t('webDeletion.confirm'),
            done: await t('webDeletion.done'),
            startAgain: await t('webDeletion.startAgain'),
          }}
        />
      </div>
    </main>
  );
}
