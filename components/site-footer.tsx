import Link from "next/link";
import { Mail, Phone } from "lucide-react";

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
          <div className="footer-contact">
            <a href="mailto:hello@workpulse.app">
              <Mail size={14} aria-hidden="true" />
              hello@workpulse.app
            </a>
            <a href="tel:+18005550142">
              <Phone size={14} aria-hidden="true" />
              +1 (800) 555-0142
            </a>
          </div>
        </div>

        <nav className="footer-nav" aria-label="Footer navigation">
          <div className="footer-column">
            <h3>Product</h3>
            <ul>
              <li><Link href="/auth/sign-up">Get started</Link></li>
              <li><Link href="/auth/login">Sign in</Link></li>
              <li><Link href="/#features">Features</Link></li>
              <li><Link href="/#how-it-works">How it works</Link></li>
            </ul>
          </div>
          <div className="footer-column">
            <h3>Company</h3>
            <ul>
              <li><Link href="/about">About</Link></li>
              <li><Link href="/contact">Contact</Link></li>
              <li><Link href="/help">Help center</Link></li>
            </ul>
          </div>
          <div className="footer-column">
            <h3>Legal</h3>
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
        <p>© {new Date().getFullYear()} WorkPulse. All rights reserved.</p>
        <p className="footer-links">
          <Link href="/legal/privacy">Privacy Policy</Link>
          <span aria-hidden="true">·</span>
          <Link href="/legal/terms">Terms of Service</Link>
          <span aria-hidden="true">·</span>
          <Link href="/legal/cookies">Cookie Policy</Link>
        </p>
      </div>
    </footer>
  );
}
