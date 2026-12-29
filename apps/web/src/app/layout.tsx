import type { Metadata } from "next";
import { Geist, Geist_Mono, Manrope } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// For the name: ΤΡΕΞΙΜΟ is Greek, the final S is Latin, and this font has both.
const brand = Manrope({
  variable: "--font-brand",
  subsets: ["greek", "latin"],
});

export const metadata: Metadata = {
  title: "Treximos",
  description: "Personal running and training management.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className={`${geistSans.variable} ${geistMono.variable} ${brand.variable}`}>
      <body>{children}</body>
    </html>
  );
}
