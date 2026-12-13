/** Code 128 for sticker barcodes.
 *
 *  A USB scanner types the decoded text and presses Enter. Code 128 is what that
 *  scanner reads for a SKU or a string of digits. Digit strings use set C (pairs),
 *  everything else that is printable ASCII uses set B. Anything else is refused
 *  so a sticker never shows bars for a code the scanner would not read back.
 */
const CODES = [  "11011001100",  "11001101100",  "11001100110",  "10010011000",  "10010001100",  "10001001100",  "10011001000",  "10011000100",  "10001100100",  "11001001000",  "11001000100",  "11000100100",  "10110011100",  "10011011100",  "10011001110",  "10111001100",  "10011101100",  "10011100110",  "11001110010",  "11001011100",  "11001001110",  "11011100100",  "11001110100",  "11101101110",  "11101001100",  "11100101100",  "11100100110",  "11101100100",  "11100110100",  "11100110010",  "11011011000",  "11011000110",  "11000110110",  "10100011000",  "10001011000",  "10001000110",  "10110001000",  "10001101000",  "10001100010",  "11010001000",  "11000101000",  "11000100010",  "10110111000",  "10110001110",  "10001101110",  "10111011000",  "10111000110",  "10001110110",  "11101110110",  "11010001110",  "11000101110",  "11011101000",  "11011100010",  "11011101110",  "11101011000",  "11101000110",  "11100010110",  "11101101000",  "11101100010",  "11100011010",  "11101111010",  "11001000010",  "11110001010",  "10100110000",  "10100001100",  "10010110000",  "10010000110",  "10000101100",  "10000100110",  "10110010000",  "10110000100",  "10011010000",  "10011000010",  "10000110100",  "10000110010",  "11000010010",  "11001010000",  "11110111010",  "11000010100",  "10001111010",  "10100111100",  "10010111100",  "10010011110",  "10111100100",  "10011110100",  "10011110010",  "11110100100",  "11110010100",  "11110010010",  "11011011110",  "11011110110",  "11110110110",  "10101111000",  "10100011110",  "10001011110",  "10111101000",  "10111100010",  "11110101000",  "11110100010",  "10111011110",  "10111101110",  "11101011110",  "11110101110",  "11010000100",  "11010010000",  "11010011100",];/** Stop pattern plus the final bar. 13 modules, not in CODES. */const STOP = "1100011101011";
const START_B = 104;
const START_C = 105;
const SWITCH_B = 100;

/** Symbol values, without the stop pattern. Null when the text cannot be encoded. */
export function code128Symbols(text: string): number[] | null {
  if (!text) return null;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code > 126) return null;
  }
  const values: number[] = [];
  if (/^\d{2,}$/.test(text)) {
    values.push(START_C);
    let i = 0;
    while (i + 1 < text.length) {
      values.push(Number(text.slice(i, i + 2)));
      i += 2;
    }
    if (i < text.length) {
      values.push(SWITCH_B);
      values.push(text.charCodeAt(i) - 32);
    }
  } else {
    values.push(START_B);
    for (let i = 0; i < text.length; i++) values.push(text.charCodeAt(i) - 32);
  }
  let sum = values[0];
  for (let i = 1; i < values.length; i++) sum += i * values[i];
  values.push(sum % 103);
  return values;
}

/** Bar/space bits, 1 = black. No quiet zone. Null when the text cannot be encoded. */
export function code128Bars(text: string): string | null {
  const symbols = code128Symbols(text);
  if (!symbols) return null;
  let bits = "";
  for (const n of symbols) bits += CODES[n];
  return bits + STOP;
}

/** An SVG barcode, quiet zone included, or null when there is nothing to draw. */
export function code128Svg(text: string): { svg: string; modules: number } | null {
  const bars = code128Bars(text);
  if (!bars) return null;
  const quiet = 10;
  const width = bars.length + quiet * 2;
  const height = 50;
  const rects: string[] = [];
  let i = 0;
  while (i < bars.length) {
    if (bars[i] !== "1") { i += 1; continue; }
    let j = i + 1;
    while (j < bars.length && bars[j] === "1") j += 1;
    rects.push(`<rect x="${i + quiet}" y="0" width="${j - i}" height="${height}" fill="#000"/>`);
    i = j;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><rect width="${width}" height="${height}" fill="#fff"/>${rects.join("")}</svg>`;
  return { svg, modules: width };
}

export function code128DataUrl(text: string): { url: string; modules: number } | null {
  const image = code128Svg(text);
  if (!image) return null;
  return { url: `data:image/svg+xml;base64,${btoa(image.svg)}`, modules: image.modules };
}
