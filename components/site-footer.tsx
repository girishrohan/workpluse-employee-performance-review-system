import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="marketing-footer">
      <div className="footer-grid">
        <div className="footer-brand">
          <Link href="/" className="footer-logo" aria-label="WorkPulse home">
            <span className="logo-mark" aria-hidden="true" />
            <span>WorkPulse</span>
          </Link>
          <p>Employee reviews, attendance, and people operations in one workspace.</p>
        </div>

        <nav className="footer-nav" aria-label="Footer navigation">
          <div className="footer-column">
            <strong>Product</strong>
            <ul>
              <li><Link href="/auth/sign-up">Get started</Link></li>
              <li><Link href="/auth/login">Sign in</Link></li>
              <li><Link href="/#work">What it covers</Link></li>
            </ul>
          </div>
          <div className="footer-column">
            <strong>Company</strong>
            <ul>
              <li><Link href="/about">About</Link></li>
              <li><Link href="/contact">Contact</Link></li>
              <li><Link href="/help">Help center</Link></li>
            </ul>
          </div>
          <div className="footer-column">
            <strong>Legal</strong>
            <ul>
              <li><Link href="/legal/privacy">Privacy</Link></li>
              <li><Link href="/legal/terms">Terms</Link></li>
              <li><Link href="/legal/cookies">Cookies</Link></li>
              <li><Link href="/legal/security">Security</Link></li>
            </ul>
          </div>
        </nav>
      </div>

      <div className="footer-bottom">
        <p>© {new Date().getFullYear()} WorkPulse</p>
        <div className="footer-links">
          <Link href="/legal/privacy">Privacy Policy</Link>
          <Link href="/legal/terms">Terms of Service</Link>
          <Link href="/legal/cookies">Cookie Policy</Link>
        </div>
      </div>
    </footer>
  );
}
