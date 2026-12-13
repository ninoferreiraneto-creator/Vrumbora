/**
 * Shows sign-in details that the API returns once and never stores in clear. Rendered only
 * from a form action's result: it is not in any URL, cookie or cache.
 */
export function OneTimeSecret({
  title,
  warning,
  rows,
  qr,
}: {
  title: string;
  warning: string;
  rows: { label: string; value: string; secret?: boolean }[];
  qr?: { label: string; help: string; dataUrl: string; text: string };
}) {
  return (
    <section className="panel secret-panel" role="status" aria-live="polite">
      <h2>{title}</h2>
      <p className="error">{warning}</p>
      <dl className="facts">
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'contents' }}>
            <dt className="muted">{r.label}</dt>
            <dd>{r.secret ? <code className="demo-code">{r.value}</code> : <strong>{r.value}</strong>}</dd>
          </div>
        ))}
      </dl>
      {qr ? (
        <div className="qr-block">
          <p className="muted small">{qr.help}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made on the server */}
          <img src={qr.dataUrl} alt={qr.label} width={200} height={200} />
          <details>
            <summary>{qr.label}</summary>
            <code className="audit-details">{qr.text}</code>
          </details>
        </div>
      ) : null}
    </section>
  );
}
