"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowRight, Menu, X } from "lucide-react";
import { AnimatedBackground } from "@/components/core/animated-background";

const links = [
  { href: "/#features", label: "Features" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/careers", label: "Careers" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const open = openPathname === pathname;

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenPathname(null);
        toggleRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  function handleDrawerKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;

    const focusable = Array.from(
      drawerRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Link href="/" className="site-logo" aria-label="WorkPulse home">
            <span className="brand-mark" aria-hidden="true" />
            <span>WorkPulse</span>
          </Link>

          <nav className="site-nav" aria-label="Primary navigation">
            {links.map((link) => (
              <Link key={link.href} href={link.href} className="nav-link-wrap">
                <AnimatedBackground
                  enableHover
                  type="spring"
                  bounce={0.2}
                  duration={0.3}
                />
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="site-header-actions">
            <Link href="/auth/login" className="site-signin">
              Sign in
            </Link>
            <Link href="/auth/sign-up" className="button button-primary site-cta">
              Get started
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>

          <button
            ref={toggleRef}
            type="button"
            className="site-menu-toggle"
            aria-label={open ? "Close navigation" : "Open navigation"}
            aria-controls="site-mobile-nav"
            aria-expanded={open}
            onClick={() => setOpenPathname(open ? null : pathname)}
          >
            {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {open && (
        <>
          <button
            type="button"
            tabIndex={-1}
            className="site-drawer-backdrop"
            aria-label="Close navigation"
            onClick={() => setOpenPathname(null)}
          />
          <nav
            id="site-mobile-nav"
            ref={drawerRef}
            className="site-drawer"
            aria-label="Mobile navigation"
            onKeyDown={handleDrawerKeyDown}
          >
            <div className="site-drawer-head">
              <Link href="/" className="site-logo" aria-label="WorkPulse home" onClick={() => setOpenPathname(null)}>
                <span className="brand-mark" aria-hidden="true" />
                <span>WorkPulse</span>
              </Link>
              <button
                type="button"
                className="site-drawer-close"
                aria-label="Close navigation"
                onClick={() => {
                  setOpenPathname(null);
                  toggleRef.current?.focus();
                }}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="site-drawer-links">
              {links.map((link) => (
                <Link key={link.href} href={link.href} onClick={() => setOpenPathname(null)}>
                  {link.label}
                </Link>
              ))}
            </div>
            <div className="site-drawer-actions">
              <Link href="/auth/login" className="button button-outline" onClick={() => setOpenPathname(null)}>
                Sign in
              </Link>
              <Link href="/auth/sign-up" className="button button-primary" onClick={() => setOpenPathname(null)}>
                Get started
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </nav>
        </>
      )}
    </>
  );
}
