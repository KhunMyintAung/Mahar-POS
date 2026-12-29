import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

/** Item photos for the Online Shop, as the app upload accepts them: JPEG, PNG
 *  or WebP, at most 400 KB each (src/lib/onlineShop.ts MAX_IMAGE_BYTES). This
 *  module is the MCP side of that rule — base64/data-URL decoding plus a
 *  guarded fetch for imageUrl — kept free of prisma/Next imports so the
 *  validation is unit-testable on its own. */
export const MCP_MAX_IMAGE_BYTES = 400 * 1024;
export const MCP_MAX_IMAGES_PER_ITEM = 4;
export type ItemImageMime = "image/jpeg" | "image/png" | "image/webp";
export interface DecodedItemImage { mime: ItemImageMime; data: Buffer }

export class ItemImageError extends Error {}

/** The real format from the bytes, or null. The declared type is never
 *  trusted on its own, exactly as decodeImageDataUrl in onlineShop.ts. */
export function sniffItemImage(data: Buffer): ItemImageMime | null {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length > 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function checked(data: Buffer, declared?: string): DecodedItemImage {
  if (data.length === 0) throw new ItemImageError("Image is empty");
  if (data.length > MCP_MAX_IMAGE_BYTES) {
    throw new ItemImageError(
      `Image is ${Math.ceil(data.length / 1024)} KB; the limit is ${MCP_MAX_IMAGE_BYTES / 1024} KB. Resize/compress it first (the app stores about 100 KB photos)`);
  }
  const mime = sniffItemImage(data);
  if (!mime) throw new ItemImageError("Only JPEG, PNG or WebP images are accepted (the bytes are none of those)");
  if (declared && declared !== mime) {
    throw new ItemImageError(`Declared type ${declared} does not match the image bytes (${mime})`);
  }
  return { mime, data };
}

const DATA_URL = /^data:(image\/(?:jpeg|webp|png));base64,([A-Za-z0-9+/]+={0,2})$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decode a data URL, or raw base64 with an optional declared mimeType.
 *  Whitespace/newlines in the base64 are tolerated (line-wrapped encoders);
 *  anything else outside the alphabet is rejected instead of silently
 *  dropped by Buffer.from. */
export function decodeItemImageBase64(input: string, mimeType?: string): DecodedItemImage {
  const trimmed = input.trim();
  const dataUrl = trimmed.match(DATA_URL);
  if (trimmed.startsWith("data:") && !dataUrl) {
    throw new ItemImageError("dataUrl must be data:image/jpeg|png|webp;base64,...");
  }
  const declared = dataUrl ? dataUrl[1] : mimeType;
  if (declared && !["image/jpeg", "image/png", "image/webp"].includes(declared)) {
    throw new ItemImageError("mimeType must be image/jpeg, image/png or image/webp");
  }
  const b64 = (dataUrl ? dataUrl[2] : trimmed).replace(/\s+/g, "");
  if (!b64 || b64.length % 4 === 1 || !BASE64.test(b64)) {
    throw new ItemImageError("Image data is not valid base64");
  }
  // Reject before allocating a huge buffer: 4 base64 chars -> 3 bytes.
  if (Math.floor(b64.length / 4) * 3 > MCP_MAX_IMAGE_BYTES + 3) {
    throw new ItemImageError(
      `Image is over the ${MCP_MAX_IMAGE_BYTES / 1024} KB limit. Resize/compress it first (the app stores about 100 KB photos)`);
  }
  return checked(Buffer.from(b64, "base64"), declared);
}

// ---------------------------------------------------------------------------
// imageUrl fetch: public http(s) only, SSRF-guarded.
//
// The hostname is resolved first and EVERY answer must be a public address;
// the request then connects to that validated address (custom lookup), so a
// second, different DNS answer cannot swap in a private target between the
// check and the connect (rebinding). Redirects are followed manually, each
// hop re-validated the same way. Only the default ports are allowed, no URL
// credentials, 10s timeout, and the body is capped while streaming.
// ---------------------------------------------------------------------------

/** True for a globally routable unicast address; false for loopback,
 *  private, link-local, CGNAT, documentation, multicast and reserved space. */
export function isPublicIpAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return false; // this-host, private, loopback
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64/10
    if (a === 169 && b === 254) return false; // link-local (cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return false; // private 172.16/12
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // 192.0.0/24, TEST-NET-1
    if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay (deprecated)
    if (a === 192 && b === 168) return false; // private
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking 198.18/15
    if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
    if (a >= 224) return false; // multicast + reserved + broadcast
    return true;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped/compatible forms are judged by the embedded IPv4 address.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) ?? lower.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicIpAddress(mapped[1]);
    if (lower === "::" || lower === "::1") return false;
    const head = lower.split(":")[0];
    const first = parseInt(head || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return false; // unique-local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return false; // multicast ff00::/8
    if (lower.startsWith("2001:db8:") || lower === "2001:db8::") return false; // documentation
    if (lower.startsWith("2001::") || lower.startsWith("2001:0:")) return false; // Teredo 2001::/32
    if (lower.startsWith("2002:")) return false; // 6to4 embeds an IPv4 target
    if (lower.startsWith("64:ff9b:")) return false; // NAT64 embeds an IPv4 target
    if (lower.startsWith("100::") || lower.startsWith("100:0:0:0:")) return false; // discard 100::/64
    // Only global unicast 2000::/3 is public.
    return (first & 0xe000) === 0x2000;
  }
  return false;
}

/** Parse and vet an image URL before any network traffic. */
export function parseItemImageUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ItemImageError("imageUrl is not a valid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ItemImageError("imageUrl must be an http:// or https:// URL");
  }
  if (url.username || url.password) throw new ItemImageError("imageUrl must not contain credentials");
  const defaultPort = url.protocol === "https:" ? "443" : "80";
  if (url.port && url.port !== defaultPort) {
    throw new ItemImageError(`imageUrl must use the default ${url.protocol}// port (${defaultPort})`);
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new ItemImageError("imageUrl host is not a public host");
  }
  if (isIP(host) && !isPublicIpAddress(host)) {
    throw new ItemImageError("imageUrl points at a non-public address");
  }
  return url;
}

interface PinnedResponse { status: number; location?: string; contentType?: string; body: Buffer }

/** One GET to a pre-validated address. The custom lookup pins the connection
 *  to `address`; TLS still verifies against the hostname (servername). */
function pinnedGet(url: URL, address: string, family: number): Promise<PinnedResponse> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const isHttps = url.protocol === "https:";
    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: url.protocol,
        hostname: host,
        port: url.port ? Number(url.port) : isHttps ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          Host: url.host,
          "User-Agent": "MaharPOS-MCP/1.1 (item image fetch)",
          Accept: "image/jpeg,image/png,image/webp",
        },
        ...(isHttps && !isIP(host) ? { servername: host } : {}),
        lookup: ((_hostname: string, options: unknown, callback: (...a: unknown[]) => void) => {
          if (options && typeof options === "object" && (options as { all?: boolean }).all) {
            callback(null, [{ address, family }]);
          } else {
            callback(null, address, family);
          }
        }) as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location: res.headers.location, body: Buffer.alloc(0) });
          return;
        }
        const declaredLength = Number(res.headers["content-length"]);
        if (Number.isFinite(declaredLength) && declaredLength > MCP_MAX_IMAGE_BYTES) {
          res.destroy();
          reject(new ItemImageError(
            `Image at imageUrl is over the ${MCP_MAX_IMAGE_BYTES / 1024} KB limit. Resize/compress it first`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MCP_MAX_IMAGE_BYTES) {
            res.destroy();
            reject(new ItemImageError(
              `Image at imageUrl is over the ${MCP_MAX_IMAGE_BYTES / 1024} KB limit. Resize/compress it first`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({
          status,
          contentType: res.headers["content-type"],
          body: Buffer.concat(chunks),
        }));
        res.on("error", reject);
      },
    );
    req.setTimeout(10_000, () => req.destroy(new ItemImageError("Fetching imageUrl timed out (10s)")));
    req.on("error", (e) => reject(
      e instanceof ItemImageError ? e : new ItemImageError(`Could not fetch imageUrl: ${e.message}`)));
    req.end();
  });
}

/** Fetch an item photo from a public URL (max 3 redirects, each re-vetted). */
export async function fetchItemImageUrl(raw: string): Promise<DecodedItemImage & { finalUrl: string }> {
  let url = parseItemImageUrl(raw);
  for (let hop = 0; hop <= 3; hop++) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let addresses: { address: string; family: number }[];
    if (isIP(host)) {
      addresses = [{ address: host, family: isIP(host) }];
    } else {
      try {
        addresses = await lookup(host, { all: true, verbatim: true });
      } catch {
        throw new ItemImageError(`Could not resolve imageUrl host ${host}`);
      }
    }
    if (addresses.length === 0 || addresses.some((a) => !isPublicIpAddress(a.address))) {
      throw new ItemImageError("imageUrl host does not resolve to a public address");
    }
    const res = await pinnedGet(url, addresses[0].address, addresses[0].family);
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) throw new ItemImageError(`imageUrl answered ${res.status} with no redirect target`);
      if (hop === 3) throw new ItemImageError("imageUrl redirects too many times");
      url = parseItemImageUrl(new URL(res.location, url).toString());
      continue;
    }
    if (res.status !== 200) throw new ItemImageError(`imageUrl answered HTTP ${res.status}`);
    const contentType = res.contentType?.split(";")[0].trim().toLowerCase();
    const declared = contentType && contentType !== "application/octet-stream" ? contentType : undefined;
    return { ...checked(res.body, declared), finalUrl: url.toString() };
  }
  throw new ItemImageError("imageUrl redirects too many times");
}
