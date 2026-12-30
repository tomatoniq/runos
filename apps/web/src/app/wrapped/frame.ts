/** The best race's screen as it was left, for Landing to carry on from. */
export type Shot = { copy: HTMLElement; at: DOMRect };

/** Around the replay, under its heading: what the yellow frame goes round, and where the landing card starts. */
export function frameAround(story: DOMRect, replay: DOMRect) {
  const left = Math.max(2, replay.left - story.left - 9);
  const top = replay.top - story.top - 8;
  return {
    left,
    top,
    width: Math.min(story.width - left - 2, replay.width + 18),
    height: Math.min(story.height - top - 2, replay.height + 16),
  };
}
