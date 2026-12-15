import { t } from '@/lib/session';
import { LoginForm } from './LoginForm';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ changed?: string; expired?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="auth-page">
      <div className="card">
        <p className="brand">{await t('admin.consoleTitle')}</p>
        <h1>{await t('admin.signInTitle')}</h1>
        <p className="muted">{await t('admin.signInSubtitle')}</p>
        {sp.changed ? <p className="ok" role="status">{await t('admin.account.changed')}</p> : null}
        {sp.expired && !sp.changed ? <p className="muted" role="status">{await t('admin.sessionEnded')}</p> : null}
        <LoginForm
          labels={{
            email: await t('admin.email'),
            password: await t('admin.password'),
            totp: await t('admin.totp'),
            signIn: await t('admin.signIn'),
          }}
        />
      </div>
    </main>
  );
}
