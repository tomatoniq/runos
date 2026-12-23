import type { Metadata } from "next";
import SharedStory from "./SharedStory";

export const metadata: Metadata = {
  title: "My year in running",
  description: "Every run, race and place from my year.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharedWrappedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedStory token={token} />;
}
