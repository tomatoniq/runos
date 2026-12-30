/** Someone's own arrangement of their video: every slide in order, and the ones left out. Kept in this browser, by year. */
export type Arrangement = { order: string[]; off: string[] };

const keyFor = (year: number) => `treximos-video-slides-${year}`;

export function savedArrangement(year: number): Arrangement | null {
  try {
    const { order, off } = JSON.parse(localStorage.getItem(keyFor(year)) ?? "null") ?? {};
    const words = (list: unknown): list is string[] => Array.isArray(list) && list.every((id) => typeof id === "string");
    return words(order) && words(off) ? { order, off } : null;
  } catch {
    return null; // private browsing, or something else wrote there
  }
}

export function saveArrangement(year: number, arrangement: Arrangement | null) {
  try {
    if (arrangement) localStorage.setItem(keyFor(year), JSON.stringify(arrangement));
    else localStorage.removeItem(keyFor(year));
  } catch {
    // Private browsing: it holds until the page is closed.
  }
}

/** The slides there are now, in the saved order. One that's new since goes after the slide it normally follows. */
export function arrange<T extends string>(slides: T[], saved: Arrangement | null): T[] {
  if (!saved) return slides;
  const list = saved.order.filter((id, i, all): id is T => (slides as string[]).includes(id) && all.indexOf(id) === i);
  slides.forEach((id, i) => {
    if (!list.includes(id)) list.splice(i ? list.indexOf(slides[i - 1]) + 1 : 0, 0, id);
  });
  return list;
}

/** What the video plays. Never nothing. */
export function playing<T extends string>(slides: T[], saved: Arrangement | null): T[] {
  const list = arrange(slides, saved).filter((id) => !saved?.off.includes(id));
  return list.length ? list : slides;
}
