import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import SmoothScroll from "@/components/SmoothScroll";

// next/font self-hosts these at build time (no runtime request to Google) and
// exposes each one as a CSS variable, which globals.css maps onto Tailwind's
// --font-sans / --font-mono theme tokens.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Blender — Create 3D models with ease",
  description:
    "Sculpt, texture, and render 3D models — from first idea to finished asset.",
};

/**
 * Root layout.
 *
 * `h-full` on <html> plus `min-h-full` on <body> gives the sticky scroll
 * sections a full-height containing block to pin against, and SmoothScroll
 * wraps everything so the whole page shares one eased scroll position.
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SmoothScroll>{children}</SmoothScroll>
      </body>
    </html>
  );
}
