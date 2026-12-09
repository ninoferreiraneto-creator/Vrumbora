import { t } from '@/lib/session';

export default async function Page() {
  return (
    <>
      <h1>{await t('admin.drivers')}</h1>
      <p className="muted">{await t('admin.comingSoon')}</p>
    </>
  );
}
