/** The best race's screen as it was left, for Landing to carry on from. */
export type Shot = { copy: HTMLElement; at: DOMRect };

/** Around the title and the replay together: what the yellow frame goes round, and where the landing card starts. */
export function frameAround(story: DOMRect, title: DOMRect, replay: DOMRect) {
  const left = Math.max(2, replay.left - story.left - 9);
  const top = title.top - story.top - 11;
  return {
    left,
    top,
    width: Math.min(story.width - left - 2, replay.width + 18),
    height: Math.min(story.height - top - 2, replay.bottom - story.top - top + 8),
  };
}
