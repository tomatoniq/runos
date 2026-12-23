import type { Metadata, Viewport } from "next";
import { Unbounded } from "next/font/google";

const display = Unbounded({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600", "800", "900"] });

export const metadata: Metadata = {
  title: "Running Wrapped · Running OS",
  description: "My year in running.",
  // Already dark: ask Dark Reader not to recolour it (it turns black-on-yellow text white).
  other: { "darkreader-lock": "true" },
};

export const viewport: Viewport = {
  themeColor: "#07070d",
  colorScheme: "dark", // stops browsers' own forced dark mode
};

export default function WrappedLayout({ children }: { children: React.ReactNode }) {
  return <div className={display.variable}>{children}</div>;
}
