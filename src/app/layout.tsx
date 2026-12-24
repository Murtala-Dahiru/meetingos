import type { Metadata, Viewport } from "next";
import { Geist_Mono, Hanken_Grotesk } from "next/font/google";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { DISPLAY_SCRIPT } from "@/lib/display-script";
import "./globals.css";

/* Hanken Grotesk carries the interface and the headlines: compact at 12–14px,
   true tabular figures, and shape at display size. Geist Mono is for keys and codes. */
const hanken = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-hanken", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3000"),
  title: {
    default: "MeetingOS: meetings that remember",
    template: "%s · MeetingOS",
  },
  description:
    "MeetingOS brings chat, video meetings, scheduling, people and meeting records into one workspace, so every conversation starts where the last one ended.",
  applicationName: "MeetingOS",
  openGraph: {
    title: "MeetingOS: meetings that remember",
    description:
      "MeetingOS brings chat, video meetings, scheduling, people and meeting records into one workspace, so every conversation starts where the last one ended.",
    siteName: "MeetingOS",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#edeff4" },
    { media: "(prefers-color-scheme: dark)", color: "#090a0d" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${hanken.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: DISPLAY_SCRIPT }} />
      </head>
      <body>
        <TooltipProvider delayDuration={250} skipDelayDuration={100}>
          <ToastProvider>{children}</ToastProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
