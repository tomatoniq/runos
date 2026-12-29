import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed, Unbounded } from "next/font/google";

const display = Unbounded({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600", "800", "900"] });

// For the Road theme only, so not fetched until it's used.
const road = Barlow({ variable: "--font-road", subsets: ["latin"], weight: ["400", "600", "700"], preload: false });
const roadDisplay = Barlow_Condensed({ variable: "--font-road-display", subsets: ["latin"], weight: ["600"], preload: false });

export const metadata: Metadata = {
  title: "Wrapped · Treximos",
  description: "My year in running.",
  // Already dark: ask Dark Reader not to recolour it (it turns black-on-yellow text white).
  other: { "darkreader-lock": "true" },
};

export const viewport: Viewport = {
  themeColor: "#07070d",
  colorScheme: "dark", // stops browsers' own forced dark mode
};

export default function WrappedLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${road.variable} ${roadDisplay.variable}`}>{children}</div>;
}
