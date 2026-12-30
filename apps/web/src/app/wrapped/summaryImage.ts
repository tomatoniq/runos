import { MONTHS, fmtNumber, paceColor, paceRange } from "./format";
import { flagSrc } from "./flags";
import { niceStep } from "./Scale";
import type { Theme } from "./themes";
import type { Wrapped } from "./types";
import { weekByWeek } from "./weekly";

const W = 1080;
const H = 1350; // 4:5, the tallest that social posts show whole
const PAD = 72;
const BELOW_BRAND = 78; // room for the name and address along the top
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

  // The mark and the name, as in Mark and Logo.
  ctx.save();
  ctx.translate(PAD - 6, 58);
  ctx.scale(2, 2);
  for (const [bx, by, bw, fill] of [[3, 16.4, 18, "#6440e0"], [6.5, 9.7, 11, "#b069d0"], [3, 3, 18, "#ff9ad6"]] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 4.6, 2.3);
    ctx.fill();
  }
  ctx.restore();
  const named = write("ΤΡΕΞΙΜ", PAD + 54, 96, (px) => brand(px, 300), 38, ink);
  write("ΟS", PAD + 54 + named, 96, (px) => brand(px, 800), 38, ink);
  write("treximos.com", W - PAD, 96, body, 28, muted, { align: "right" });
  ctx.fillStyle = line;
  ctx.fillRect(PAD, 130, W - 2 * PAD, 2);
  ctx.translate(0, BELOW_BRAND); // the rest is laid out from here down

  // The flags sit beside the title if they fit. If not, they go under it, on two lines at most, and the rest moves down.
  ctx.font = body(42, 600);
  const beside = ctx.measureText(text.title).width + flags.length * 74 <= W - 2 * PAD;
  const per = beside ? flags.length : Math.ceil(flags.length / 2);
  const flagW = beside ? 60 : Math.min(60, Math.floor((W - 2 * PAD - (per - 1) * 14) / per));
  const flagH = Math.round((flagW * 2) / 3);
  const drop = beside ? 0 : Math.ceil(flags.length / per) * (flagH + 10) + 18;
  write(text.title, PAD, 118, (px) => body(px, 600), 42, muted, { room: W - 2 * PAD - (beside ? flags.length * 74 : 0) });
  flags.forEach((flag, i) => {
    if (beside) ctx.drawImage(flag, W - PAD - (flags.length - i) * 74 + 14, 84, flagW, flagH);
    else ctx.drawImage(flag, PAD + (i % per) * (flagW + 14), 142 + Math.floor(i / per) * (flagH + 10), flagW, flagH);
  });
  write(String(data.year), PAD - 6, 286 + drop, display, 190, ink);
  let x = PAD;
  ctx.font = body(38, 600);
  const spread = 40;
  const factsWide = text.facts.reduce((sum, f) => sum + ctx.measureText(f).width, 0) + spread * (text.facts.length - 1);
  const factPx = Math.min(38, Math.floor((38 * (W - 2 * PAD)) / factsWide));
  for (const fact of text.facts) x += write(fact, x, 364 + drop, (px) => body(px, 600), factPx, ink) + (spread * factPx) / 38;

  // The chart, on whole pixels.
  write("Every run, week by week", PAD, 442 + drop, body, 28, muted);
  const weeks = weekByWeek(data);
  const most = Math.max(1, ...weeks.map((w) => w.km));
  const [left, right, top, base] = [PAD + 56, W - PAD, 500 + drop, 968];
  const yOf = (km: number) => Math.round(base - (km / most) * (base - top));
  const xOf = (i: number) => Math.round(left + (i / weeks.length) * (right - left + 4));
  ctx.lineWidth = 2;
  for (let km = niceStep(most); km <= most; km += niceStep(most)) {
    ctx.fillStyle = line;
    ctx.fillRect(left, yOf(km), right - left, 2);
    write(String(km), left - 14, yOf(km) + 9, body, 26, muted, { align: "right" });
  }
  const [fast, slow] = paceRange(data.runs);
  const stripes = (sx: number, sy: number, w: number, h: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, w, h);
    ctx.clip();
    ctx.strokeStyle = paper;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let s = -h; s < w + h; s += 11) {
      ctx.moveTo(sx + s, sy + h);
      ctx.lineTo(sx + s + h, sy);
    }
    ctx.stroke();
    ctx.restore();
  };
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
      if (run.indoor) stripes(sx, bottom - high, wide, high);
    }
    if (week.km === most) write(fmtNumber(most), sx + wide / 2, top - 12, (px) => body(px, 700), 26, ink, { align: "center" });
  });
  ctx.fillStyle = line;
  ctx.fillRect(left, base, right - left, 2);
  const start = Date.parse(`${weeks[0].start}T00:00:00Z`);
  MONTHS.forEach((month, m) => {
    const at = (Date.UTC(data.year, m, 15) - start) / (weeks.length * WEEK);
    if (at < 1) write(month[0], left + at * (right - left), base + 38, body, 26, muted, { align: "center" });
  });

  // What the colours mean.
  const keyY = 1056;
  x = PAD + write("Slower", PAD, keyY, body, 26, muted) + 14;
  const ramp = ctx.createLinearGradient(x, 0, x + 110, 0);
  for (let t = 0; t <= 1; t += 0.125) ramp.addColorStop(t, paceColor(slow - t * (slow - fast), fast, slow, theme.pace));
  ctx.fillStyle = ramp;
  ctx.fillRect(x, keyY - 16, 110, 14);
  x += 124;
  x += write("Faster", x, keyY, body, 26, muted) + 38;
  if (data.runs.some((r) => r.is_race)) {
    ctx.fillStyle = gold;
    ctx.fillRect(x, keyY - 18, 26, 18);
    x += 38 + write("Race", x + 38, keyY, body, 26, muted) + 38;
  }
  if (data.runs.some((r) => r.indoor)) {
    ctx.fillStyle = paceColor((fast + slow) / 2, fast, slow, theme.pace);
    ctx.fillRect(x, keyY - 18, 26, 18);
    stripes(x, keyY - 18, 26, 18);
    x += 38 + write("Indoor", x + 38, keyY, body, 26, muted) + 38;
  }

  const column = (W - 2 * PAD) / text.stats.length;
  ctx.fillStyle = line;
  ctx.fillRect(PAD, 1092, W - 2 * PAD, 2);
  text.stats.forEach(([label, value], i) => {
    write(label, PAD + i * column, 1138, body, 26, muted, { room: column - 16 });
    write(value, PAD + i * column, 1194, display, 48, ink, { room: column - 22 });
  });

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"));
}
