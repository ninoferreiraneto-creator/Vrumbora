import type { DemoOtpCodeDto } from '@vrumbora/contracts';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatDateTime } from '@/lib/format';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';

/** Demo environments only: sign-in codes that a real deployment would send by SMS. */
export default async function DemoCodesPage() {
  const admin = await getAdmin();
  if (admin?.role !== 'SUPER_ADMIN') notFound();
  let codes: DemoOtpCodeDto[];
  try {
    codes = await apiFetch<DemoOtpCodeDto[]>('/v1/admin/demo/otp-codes');
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 404) notFound();
    throw e;
  }
  const locale = await getLocale();
  return (
    <>
      <AutoRefresh seconds={5} />
      <h1>{await t('admin.demo.title')}</h1>
      <p className="alert">{await t('admin.demo.warning')}</p>
      <p className="muted">{await t('admin.demo.hint')}</p>
      {codes.length === 0 ? (
        <p className="muted">{await t('admin.demo.none')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.demo.phone')}</th>
              <th scope="col">{await t('admin.demo.code')}</th>
              <th scope="col">{await t('admin.demo.sent')}</th>
              <th scope="col">{await t('admin.demo.expires')}</th>
            </tr>
          </thead>
          <tbody>
            {codes.map((c) => (
              <tr key={c.phoneE164}>
                <td>{c.phoneE164}</td>
                <td><strong className="demo-code">{c.code}</strong></td>
                <td>{formatDateTime(c.sentAt, locale)}</td>
                <td>{formatDateTime(c.expiresAt, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
