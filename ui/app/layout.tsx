import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import SiteHeader from "@/components/SiteHeader";
import { site } from "@/lib/data";
import "./globals.css";

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: {
    default: "Dead Canary: release safety benchmark",
    template: "%s | Dead Canary",
  },
  description:
    "Canary releases for an ML prediction service on Kubernetes, with automated rollback on system and model-quality metrics. Results from a fault-injection benchmark.",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { summary } = site;
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <SiteHeader stamp={`bench ${summary.tag}, ${summary.valid_runs} runs`} />
        <main id="main">{children}</main>
        <footer>
          <div className="wrap">
            Every number on this site comes from bench/results (written by make
            bench on a kind cluster) and from the training and calibration
            outputs, exported by bench/export_ui.py.
          </div>
        </footer>
      </body>
    </html>
  );
}
