/** How a slip's text is split before it is drawn onto the RawBT picture.
 *
 *  The on-screen preview is shaped by the browser: "မဟာရွှေ" is three syllables,
 *  မ / ဟာ / ရွှေ. The picture used to walk the same text one UTF-16 unit at a time
 *  and call fillText on each piece. A Myanmar vowel that the usual grapheme
 *  rules leave off its base (ာ U+102C, ါ U+102B, း U+1038) was then drawn on
 *  its own, so "ဟာ" and "ရွှေ" came out as loose marks. "မ" has no mark, so it
 *  was the one letter that still looked right.
 *
 *  A line is drawn as script runs (one fillText per run). A run is never a
 *  broken syllable. Myanmar is drawn with a face that actually has the letters,
 *  not with Arial first: the slip's CSS font starts with Arial, which has no
 *  Myanmar, and a phone's canvas does not reshape those syllables from a
 *  fallback the way the page does.
 */

export type SlipScript = "myanmar" | "thai" | "other";

export interface TextCluster {
  text: string;
  start: number;
  end: number;
}

/** Marks that belong to the Myanmar syllable before them. The default grapheme
 *  rules already keep ေ ွ ှ with the base, and leave these three behind. */
const MYANMAR_MARK = /[\u102B\u102C\u1038]/;

function graphemes(text: string): TextCluster[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((part) => ({
      text: part.segment,
      start: part.index,
      end: part.index + part.segment.length,
    }));
  }
  const out: TextCluster[] = [];
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i) ?? 0;
    const end = i + (cp > 0xffff ? 2 : 1);
    out.push({ text: text.slice(i, end), start: i, end });
    i = end;
  }
  return out;
}

function markOnly(text: string): boolean {
  return [...text].every((ch) => MYANMAR_MARK.test(ch));
}

/** Syllables a printer can draw. "မဟာရွှေ" is မ, ဟာ, ရွှေ — never ဟ and ာ apart. */
export function textClusters(text: string): TextCluster[] {
  const out: TextCluster[] = [];
  for (const part of graphemes(text)) {
    const prev = out[out.length - 1];
    if (prev && markOnly(part.text) && prev.text !== "\n" && prev.text !== "\r") {
      prev.text += part.text;
      prev.end = part.end;
    } else {
      out.push({ ...part });
    }
  }
  return out;
}

function scriptOf(cluster: string): SlipScript {
  const cp = cluster.codePointAt(0) ?? 0;
  if ((cp >= 0x1000 && cp <= 0x109f) || (cp >= 0xaa60 && cp <= 0xaa7f) || (cp >= 0xa9e0 && cp <= 0xa9ff)) return "myanmar";
  if (cp >= 0x0e00 && cp <= 0x0e7f) return "thai";
  return "other";
}

export interface ScriptRun {
  text: string;
  script: SlipScript;
}

/** Consecutive syllables of one script. The whole shop name is one Myanmar run,
 *  so it is one fillText and the shaper sees ဟာ and ရွှေ intact. */
export function scriptRuns(text: string): ScriptRun[] {
  const runs: ScriptRun[] = [];
  for (const cluster of textClusters(text)) {
    if (cluster.text === "\n" || cluster.text === "\r") continue;
    const script = scriptOf(cluster.text);
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += cluster.text;
    else runs.push({ text: cluster.text, script });
  }
  return runs;
}

export interface FontChoice {
  fontStyle: string;
  fontWeight: string;
  fontSize: string;
  fontFamily: string;
}

/** The canvas face for one run. Myanmar and Thai name a face that has the
 *  letters. English keeps the slip's own family (Arial), so it is not redrawn
 *  in a Myanmar face. `loaded` is a face the page has already fetched
 *  (next/font's Myanmar family), and it is tried first. */
export function canvasFont(script: SlipScript, face: FontChoice, loaded: readonly string[] = []): string {
  const prefix = `${face.fontStyle || "normal"} ${face.fontWeight || "400"} ${face.fontSize || "12px"}`;
  const quoted = loaded.filter(Boolean).map((name) => `"${name.replace(/"/g, "")}"`);
  if (script === "myanmar") {
    return `${prefix} ${[...quoted, '"Noto Sans Myanmar"', '"Myanmar Text"', '"Myanmar Sangam MN"', "Pyidaungsu"].join(", ")}, sans-serif`;
  }
  if (script === "thai") {
    return `${prefix} "Noto Sans Thai", "Leelawadee UI", Thonburi, sans-serif`;
  }
  return `${prefix} ${face.fontFamily || "sans-serif"}`;
}
