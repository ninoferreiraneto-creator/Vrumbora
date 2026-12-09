import { t } from '@/lib/session';

export default async function Page() {
  return (
    <>
      <h1>{await t('admin.pricing')}</h1>
      <p className="muted">{await t('admin.comingSoon')}</p>
    </>
  );
}
