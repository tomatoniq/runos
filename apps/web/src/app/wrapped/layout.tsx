import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Fraunces, Space_Grotesk, Unbounded } from "next/font/google";

// Display fonts for the themes. Each is only downloaded when a theme uses it.
const display = Unbounded({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600", "800", "900"] });
const serif = Fraunces({ variable: "--font-serif", subsets: ["latin"], style: ["normal", "italic"] });
const condensed = Barlow_Condensed({
  variable: "--font-condensed",
  subsets: ["latin"],
  weight: ["500", "700", "800"],
  style: ["normal", "italic"],
});
const grotesk = Space_Grotesk({ variable: "--font-grotesk", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Running Wrapped · Running OS",
  description: "Your year in running.",
};

export const viewport: Viewport = {
  themeColor: "#07070d",
};

export default function WrappedLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${display.variable} ${serif.variable} ${condensed.variable} ${grotesk.variable}`}>{children}</div>
  );
}
