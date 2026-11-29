export function AuthLoading() {
  return (
    <main className="auth-page auth-loading-page" aria-busy="true" aria-label="Loading sign-in page">
      <div className="auth-aside auth-skeleton-aside" aria-hidden="true" />
      <section className="auth-panel" aria-hidden="true">
        <div className="auth-card auth-skeleton-card">
          <div className="auth-skeleton-line auth-skeleton-eyebrow" />
          <div className="auth-skeleton-line auth-skeleton-title" />
          <div className="auth-skeleton-line auth-skeleton-copy" />
          <div className="auth-skeleton-field" />
          <div className="auth-skeleton-field" />
          <div className="auth-skeleton-button" />
        </div>
      </section>
    </main>
  );
}
