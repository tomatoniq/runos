import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed, Unbounded } from "next/font/google";

const display = Unbounded({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600", "800", "900"], preload: false }); // Midnight only

const road = Barlow({ variable: "--font-road", subsets: ["latin"], weight: ["400", "600", "700"] });
const roadDisplay = Barlow_Condensed({ variable: "--font-road-display", subsets: ["latin"], weight: ["600"] });

export const metadata: Metadata = {
  title: "Wrapped · Treximos",
  description: "Your year in running.",
  // Already dark: ask Dark Reader not to recolour it (it turns black-on-yellow text white).
  other: { "darkreader-lock": "true" },
};

export const viewport: Viewport = {
  themeColor: "#232628",
  colorScheme: "dark", // stops browsers' own forced dark mode
};

export default function WrappedLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${road.variable} ${roadDisplay.variable}`}>{children}</div>;
}
