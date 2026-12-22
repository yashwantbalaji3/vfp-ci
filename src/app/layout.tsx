import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { TimezoneSync } from "@/components/diary/timezone-sync";
import { Suspense } from "react";
import { NavProgress } from "@/components/nav-progress";
import { OfflineNotice } from "@/components/offline-notice";
import { BRAND } from "@/config/brand";
import "./globals.css";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL;

// Plate Postcard type (docs/119 section 4): self-hosted, SIL Open Font Licence (licences in src/app/fonts/), no request to
// any font service. "swap" shows text at once in the fallback font while these load.
const display = localFont({ src: "./fonts/fraunces-latin-wght.woff2", variable: "--font-display", weight: "100 900", display: "swap", fallback: ["Georgia", "Times New Roman", "serif"] });
const text = localFont({ src: "./fonts/inter-latin-wght.woff2", variable: "--font-text", weight: "100 900", display: "swap", fallback: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "Arial", "sans-serif"] });
const data = localFont({ src: "./fonts/ibm-plex-mono-latin-600.woff2", variable: "--font-data", weight: "600", display: "swap", fallback: ["ui-monospace", "Menlo", "Consolas", "monospace"] });

export const metadata: Metadata = {
  // Each page names itself; the brand follows ("Protein Explorer · Plate Postcard").
  title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
  description: BRAND.tagline,
  applicationName: BRAND.name,
  ...(APP_URL ? { metadataBase: new URL(APP_URL) } : {}),
  // The social preview image is src/app/opengraph-image.png (the stacked logo on its own cream).
  openGraph: { type: "website", siteName: BRAND.name, title: BRAND.name, description: BRAND.tagline },
  twitter: { card: "summary_large_image", title: BRAND.name, description: BRAND.tagline },
  robots: { index: false, follow: false },
};

// "cover" lets the page reach the screen edges on iPhones, so env(safe-area-inset-*) has real
// values and the tab bar, cooking buttons and map sheet keep clear of the home bar (MAP-1.1).
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: BRAND.green };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${data.variable}`}>
      <body>
        <OfflineNotice />
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        {children}
        <TimezoneSync />
      </body>
    </html>
  );
}
