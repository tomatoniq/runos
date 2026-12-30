import { readFit, type Done } from "./fit";
import { entriesOf, type Entry } from "./zip";

/**
 * Goes through the file Garmin sends to anyone who asks for all their data, here on their own device, and sends on only their
 * activities. It holds much more than that (sleep, weight, messages), and none of it is opened.
 */
export type Going = { looked: number; of: number; runs: number; others: number; added: number };

const SAME_S = 120;
const BATCH_BYTES = 600_000;

/** Names people gave their runs, by when they started. The recordings don't have them, but a list beside them does. */
async function namesIn(entries: Entry[]) {
  const names: [number, string][] = [];
  for (const entry of entries.filter((e) => /summarizedActivities\w*\.json$/i.test(e.name))) {
    try {
      const found = JSON.parse(await (await entry.open()).text());
      const lists = (Array.isArray(found) ? found : [found]).flatMap((f) => f?.summarizedActivitiesExport ?? f ?? []);
      for (const a of lists) {
        const at = Number(a?.beginTimestamp ?? a?.startTimeGmt);
        if (at > 0 && typeof a.name === "string" && a.name) names.push([at / 1000, a.name.slice(0, 200)]);
      }
    } catch {
      // Only names: they do without.
    }
  }
  return names.sort((a, b) => a[0] - b[0]);
}

function named(names: [number, string][], start: number) {
  let [low, high] = [0, names.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (names[mid][0] < start - SAME_S) low = mid + 1;
    else high = mid;
  }
  return names[low] && Math.abs(names[low][0] - start) <= SAME_S ? names[low][1] : null;
}

export async function bringIn(file: File, send: (some: Done[]) => Promise<number>, tell: (going: Going) => void, stopped: () => boolean): Promise<Going> {
  const going: Going = { looked: 0, of: 0, runs: 0, others: 0, added: 0 };
  const outer = await entriesOf(file);
  const names = await namesIn(outer);
  // The recordings are in zips of their own inside it. Or somebody has unpacked it and picked one of those.
  const parts = outer.filter((e) => /\.zip$/i.test(e.name) && /upload/i.test(e.name));
  const loose = outer.filter((e) => /\.fit$/i.test(e.name));
  if (!parts.length && !loose.length) throw new Error("nothing");
  let waiting: Done[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!waiting.length) return;
    going.added += await send(waiting);
    [waiting, bytes] = [[], 0];
    tell({ ...going });
  };
  const through = async (entries: Entry[]) => {
    const fits = entries.filter((e) => /\.fit$/i.test(e.name));
    going.of += fits.length;
    for (const entry of fits) {
      if (stopped()) return;
      try {
        const done = readFit(await (await entry.open()).arrayBuffer());
        if (done) {
          done.name = named(names, Date.parse(done.start) / 1000);
          const long = JSON.stringify(done).length;
          if (bytes + long > BATCH_BYTES || waiting.length >= 300) await flush();
          waiting.push(done);
          bytes += long;
          going[done.readings ? "runs" : "others"]++;
        }
      } catch (e) {
        if (e instanceof Error && e.name === "Sending") throw e;
        // One that can't be read doesn't spoil the rest.
      }
      if (++going.looked % 20 === 0) {
        tell({ ...going });
        await new Promise((r) => setTimeout(r)); // so that the page keeps up
      }
    }
  };
  await through(loose);
  for (const part of parts) if (!stopped()) await through(await entriesOf(await part.open()));
  await flush();
  tell({ ...going });
  return going;
}
