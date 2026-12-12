import { cookies } from 'next/headers';
import { API_URL, SESSION_COOKIE } from '@/lib/session';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Streams the trips CSV from the API with the admin's own token (it never reaches the browser). */
export async function GET(req: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return new Response('Unauthorized', { status: 401 });
  const sp = new URL(req.url).searchParams;
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const cityId = sp.get('cityId') ?? '';
  if (!DATE.test(from) || !DATE.test(to) || (cityId && !UUID.test(cityId))) return new Response('Bad request', { status: 400 });
  const q = new URLSearchParams({ from, to, ...(cityId ? { cityId } : {}) });
  const res = await fetch(`${API_URL}/v1/admin/reports/rides.csv?${q.toString()}`, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok || !res.body) return new Response('Error', { status: res.status === 401 || res.status === 403 ? res.status : 502 });
  return new Response(res.body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="vrumbora-rides-${from}-${to}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
