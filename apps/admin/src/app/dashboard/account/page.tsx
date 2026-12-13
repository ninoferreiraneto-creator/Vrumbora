import { t } from '@/lib/session';
import { PasswordForm } from './PasswordForm';

export default async function AccountPage() {
  return (
    <>
      <h1>{await t('admin.account.title')}</h1>
      <section className="panel">
        <h2>{await t('admin.account.changePassword')}</h2>
        <p className="muted small">{await t('admin.account.note')}</p>
        <PasswordForm
          labels={{
            current: await t('admin.account.current'),
            next: await t('admin.account.next'),
            repeat: await t('admin.account.repeat'),
            submit: await t('admin.account.submit'),
          }}
        />
      </section>
    </>
  );
}
