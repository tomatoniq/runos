import { MONTHS, fmtNumber, paceColor, paceRange } from "./format";
import { flagSrc } from "./flags";
import { niceStep } from "./Scale";
import type { Theme } from "./themes";
import type { Wrapped } from "./types";
import { weekByWeek } from "./weekly";

const W = 1080;
const H = 1350; // 4:5, the tallest that social posts show whole
const PAD = 72;
const WEEK = 7 * 86_400_000;

export type SummaryText = { title: string; facts: string[]; stats: [string, string][]; flags: string[] };

/** A flag as a picture. Firefox only draws an SVG that says how big it is. */
async function flagPicture(code: string) {
  let svg = flagSrc(code);
  svg = svg.startsWith("data:") ? decodeURIComponent(svg.slice(svg.indexOf(",") + 1)) : await (await fetch(svg)).text();
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(svg.replace("<svg ", '<svg width="180" height="120" '))}`;
  await image.decode();
  return image;
}

/** The summary card as a picture, in the colours and lettering of `card`, the one on screen. */
export async function summaryImage(data: Wrapped, theme: Theme, card: HTMLElement, text: SummaryText): Promise<Blob> {
  const css = getComputedStyle(card);
  const colour = (name: string) => css.getPropertyValue(name).trim();
  const [paper, ink, muted, line, gold] = ["--surface", "--ink", "--muted", "--line", "--gold"].map(colour);
  const heading = getComputedStyle(card.querySelector("h2") ?? card);
  const display = (px: number) => `${heading.fontWeight} ${px}px ${heading.fontFamily}`;
  const body = (px: number, weight = 400) => `${weight} ${px}px ${css.fontFamily}`;
  const brand = (px: number, weight: number) => `${weight} ${px}px ${getComputedStyle(document.querySelector(".logo") ?? card).fontFamily}`;
  await Promise.allSettled([display(100), body(30), body(30, 600), body(30, 700), brand(40, 300), brand(40, 800)].map((font) => document.fonts.load(font, "Ξ2026")));
  const flags = (await Promise.allSettled(text.flags.map(flagPicture))).flatMap((f) => (f.status === "fulfilled" ? [f.value] : []));

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  /** Writes text, smaller if it wouldn't fit `room`. Returns its width. */
  const write = (words: string, x: number, y: number, font: (px: number) => string, px: number, fill: string, { align = "left" as CanvasTextAlign, room = W - 2 * PAD } = {}) => {
    ctx.font = font(px);
    const wide = ctx.measureText(words).width;
    if (wide > room) ctx.font = font(Math.floor((px * room) / wide));
    ctx.textAlign = align;
    ctx.fillStyle = fill;
    ctx.fillText(words, x, y);
    return Math.min(wide, room);
  };
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // The year against the left, as wide as the name over it at least, so the name can be centred on it.
  const measured = (font: (px: number) => string, px: number, words: string) => ((ctx.font = font(px)), ctx.measureText(words).width);
  const nameWide = measured((px) => body(px, 600), 42, text.title);
  const yearPx = Math.min(250, Math.max(190, Math.ceil((190 * (nameWide + 8)) / measured(display, 190, String(data.year)))));
  const yearWide = measured(display, yearPx, String(data.year));
  write(text.title, PAD + Math.max(yearWide, nameWide) / 2, 108, (px) => body(px, 600), 42, muted, { align: "center" });
  write(String(data.year), PAD + Math.max(0, (nameWide - yearWide) / 2), 296, display, yearPx, ink);

  // The mark and name, top right, as in Mark and Logo.
  const [thin, bold] = [measured((px) => brand(px, 300), 38, "ΤΡΕΞΙΜ"), measured((px) => brand(px, 800), 38, "ΟS")];
  const brandLeft = W - PAD - (54 + thin + bold);
  ctx.save();
  ctx.translate(brandLeft - 6, 70);
  ctx.scale(2, 2);
  for (const [bx, by, bw, fill] of [[3, 16.4, 18, "#6440e0"], [6.5, 9.7, 11, "#b069d0"], [3, 3, 18, "#ff9ad6"]] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 4.6, 2.3);
    ctx.fill();
  }
  ctx.restore();
  const named = write("ΤΡΕΞΙΜ", brandLeft + 54, 108, (px) => brand(px, 300), 38, ink);
  write("ΟS", brandLeft + 54 + named, 108, (px) => brand(px, 800), 38, ink);

  // The figures, spread across the card.
  const factsY = 376;
  ctx.font = body(38, 600);
  const factsWide = text.facts.reduce((sum, f) => sum + ctx.measureText(f).width, 0);
  const factPx = Math.min(38, Math.floor((38 * (W - 2 * PAD - 24 * (text.facts.length - 1))) / factsWide));
  ctx.font = body(factPx, 600);
  const widths = text.facts.map((f) => ctx.measureText(f).width);
  const space = text.facts.length > 1 ? (W - 2 * PAD - widths.reduce((a, b) => a + b, 0)) / (text.facts.length - 1) : 0;
  let x = text.facts.length > 1 ? PAD : (W - widths[0]) / 2;
  text.facts.forEach((fact, i) => (x += write(fact, x, factsY, (px) => body(px, 600), factPx, ink) + space));

  // The flags, centred, on two lines at most.
  const fits = flags.length * 74 - 14 <= W - 2 * PAD;
  const per = fits ? flags.length : Math.ceil(flags.length / 2);
  const flagW = fits ? 60 : Math.min(60, Math.floor((W - 2 * PAD - (per - 1) * 14) / per));
  const flagH = Math.round((flagW * 2) / 3);
  flags.forEach((flag, i) => {
    const row = Math.floor(i / per);
    const inRow = Math.min(per, flags.length - row * per);
    ctx.drawImage(flag, Math.round((W - inRow * (flagW + 14) + 14) / 2) + (i % per) * (flagW + 14), 410 + row * (flagH + 10), flagW, flagH);
  });
  const flagsEnd = flags.length ? 410 + Math.ceil(flags.length / per) * (flagH + 10) : 400;

  // The chart, on whole pixels.
  const weeks = weekByWeek(data);
  const most = Math.max(1, ...weeks.map((w) => w.km));
  // Every week the same width: whole pixels, with what's left over split between the sides.
  const [from, to, top, base] = [PAD + 56, W - PAD, flagsEnd + 86, 992];
  const pitch = Math.floor((to - from + 4) / weeks.length);
  const left = from + Math.floor((to - from + 4 - pitch * weeks.length) / 2);
  const right = left + pitch * weeks.length - 4;
  const yOf = (km: number) => Math.round(base - (km / most) * (base - top));
  const xOf = (i: number) => left + i * pitch;
  ctx.lineWidth = 2;
  for (let km = niceStep(most); km <= most; km += niceStep(most)) {
    ctx.fillStyle = line;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(left, yOf(km), right - left, 2);
    ctx.globalAlpha = 1;
    write(String(km), left - 14, yOf(km) + 9, body, 26, muted, { align: "right" });
  }
  const [fast, slow] = paceRange(data.runs);
  weeks.forEach((week, i) => {
    const [sx, wide] = [xOf(i), xOf(i + 1) - xOf(i) - 4];
    ctx.fillStyle = paper;
    ctx.fillRect(sx, yOf(week.km) + 2, wide, base - yOf(week.km) - 2);
    let km = 0;
    for (const run of week.runs) {
      const bottom = yOf(km);
      km += run.km;
      const high = Math.max(2, bottom - yOf(km) - 2);
      ctx.fillStyle = run.is_race ? gold : paceColor(run.pace_s, fast, slow, theme.pace);
      ctx.fillRect(sx, bottom - high, wide, high);
    }
    if (week.km === most) {
      ctx.font = body(26);
      const words = `Biggest week: ${fmtNumber(most)} km`;
      const half = ctx.measureText(words).width / 2;
      write(words, Math.min(right - half, Math.max(left + half, sx + wide / 2)), top - 14, body, 26, muted, { align: "center" });
    }
  });
  ctx.fillStyle = line;
  ctx.fillRect(left, base, right - left, 2);
  const start = Date.parse(`${weeks[0].start}T00:00:00Z`);
  MONTHS.forEach((month, m) => {
    const at = (Date.UTC(data.year, m, 15) - start) / (weeks.length * WEEK);
    if (at < 1) write(month[0], left + at * (right - left), base + 38, body, 26, muted, { align: "center" });
  });

  // What the colours mean.
  const keyY = 1074;
  x = PAD + write("Slower", PAD, keyY, body, 26, muted) + 14;
  const ramp = ctx.createLinearGradient(x, 0, x + 110, 0);
  for (let t = 0; t <= 1; t += 0.125) ramp.addColorStop(t, paceColor(slow - t * (slow - fast), fast, slow, theme.pace));
  ctx.fillStyle = ramp;
  ctx.fillRect(x, keyY - 16, 110, 14);
  x += 124;
  x += write("Faster", x, keyY, body, 26, muted) + 38;
  if (data.runs.some((r) => r.is_race)) x += write("Race", x, keyY, (px) => body(px, 700), 26, gold) + 38;

  const column = (W - 2 * PAD) / text.stats.length;
  ctx.fillStyle = line;
  ctx.fillRect(PAD, 1104, W - 2 * PAD, 2);
  text.stats.forEach(([label, value], i) => {
    write(label, PAD + i * column, 1146, body, 26, muted, { room: column - 16 });
    write(value, PAD + i * column, 1204, display, 48, ink, { room: column - 22 });
  });

  write("treximos.com", W - PAD, 1280, body, 28, muted, { align: "right" });

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"));
}
