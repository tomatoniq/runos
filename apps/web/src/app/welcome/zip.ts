/** Reads a zip without loading it whole, so that one of several gigabytes can be looked through on a phone. */
export type Entry = { name: string; size: number; open: () => Promise<Blob> };

const at = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());

export async function entriesOf(file: Blob): Promise<Entry[]> {
  // The list is at the end, and how to find it is at the very end, before a comment of any length.
  const from = Math.max(0, file.size - 66_000);
  const tail = await at(file, from, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  let [size, start] = [tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  if (size === 0xffffffff || start === 0xffffffff || tail.getUint16(end + 10, true) === 0xffff) {
    // Over 4 GB, the real numbers are elsewhere.
    const where = Number(tail.getBigUint64(end - 20 + 8, true));
    const big = await at(file, where, where + 56);
    if (big.getUint32(0, true) !== 0x06064b50) throw new Error("not a zip");
    [size, start] = [Number(big.getBigUint64(40, true)), Number(big.getBigUint64(48, true))];
  }
  const list = await at(file, start, start + size);
  const text = new TextDecoder();
  const out: Entry[] = [];
  for (let p = 0; p + 46 <= list.byteLength && list.getUint32(p, true) === 0x02014b50; ) {
    const method = list.getUint16(p + 10, true);
    let [packed, whole, offset] = [list.getUint32(p + 20, true), list.getUint32(p + 24, true), list.getUint32(p + 42, true)];
    const [nameLong, extraLong, commentLong] = [28, 30, 32].map((k) => list.getUint16(p + k, true));
    const name = text.decode(new Uint8Array(list.buffer, p + 46, nameLong));
    for (let x = p + 46 + nameLong, stop = x + extraLong; x + 4 <= stop; x += 4 + list.getUint16(x + 2, true)) {
      if (list.getUint16(x, true) !== 1) continue;
      let q = x + 4;
      const next = () => ((q += 8), Number(list.getBigUint64(q - 8, true)));
      if (whole === 0xffffffff) whole = next();
      if (packed === 0xffffffff) packed = next();
      if (offset === 0xffffffff) offset = next();
    }
    const [bytes, begins] = [packed, offset];
    out.push({
      name,
      size: whole,
      open: async () => {
        const head = await at(file, begins, begins + 30);
        const first = begins + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const part = file.slice(first, first + bytes);
        if (method === 0) return part;
        if (method !== 8) throw new Error("packed in a way that can't be read");
        return new Response(part.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      },
    });
    p += 46 + nameLong + extraLong + commentLong;
  }
  return out;
}
