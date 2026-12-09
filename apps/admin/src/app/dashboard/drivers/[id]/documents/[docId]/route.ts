import { type NextRequest, NextResponse } from 'next/server';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Opens a KYC file. The API token never reaches the browser: this server route asks the
 * API for a 60-second presigned link (the API audits the view) and redirects to it.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await ctx.params;
  if (!UUID.test(id) || !UUID.test(docId)) return new NextResponse('Not found', { status: 404 });
  try {
    const { url } = await apiFetch<{ url: string }>(`/v1/admin/drivers/${id}/documents/${docId}/view-url`);
    const res = NextResponse.redirect(url, 302);
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('Referrer-Policy', 'no-referrer');
    return res;
  } catch (e) {
    const status = e instanceof AdminApiError ? e.status : 500;
    return new NextResponse(e instanceof AdminApiError ? (e.problem?.code ?? 'Error') : 'Error', { status });
  }
}
