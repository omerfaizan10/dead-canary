"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Mark from "./Mark";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/runs", label: "Runs" },
  { href: "/faults", label: "Faults" },
  { href: "/thresholds", label: "Thresholds" },
  { href: "/pipeline", label: "Pipeline" },
];

export default function SiteHeader({ stamp }: { stamp: string }) {
  const path = usePathname() ?? "/";
  const current = (href: string) =>
    href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
  return (
    <header className="masthead">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="wrap">
        <Link className="wordmark" href="/">
          <Mark />
          dead canary
        </Link>
        <nav className="nav" aria-label="Pages">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={current(l.href) ? "page" : undefined}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <span className="runstamp mono">{stamp}</span>
      </div>
    </header>
  );
}
