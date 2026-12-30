import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";

const road = Barlow({ variable: "--font-road", subsets: ["latin"], weight: ["400", "600", "700"] });
const roadDisplay = Barlow_Condensed({ variable: "--font-road-display", subsets: ["latin"], weight: ["600"] });

export const metadata: Metadata = {
  title: "Welcome · Treximos",
  description: "Getting your running into Treximos.",
  other: { "darkreader-lock": "true" }, // already dark
};

export const viewport: Viewport = { themeColor: "#232628", colorScheme: "dark" };

export default function WelcomeLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${road.variable} ${roadDisplay.variable}`}>{children}</div>;
}
