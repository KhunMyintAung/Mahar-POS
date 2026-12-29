/** External item photos: the image lives outside Mahar POS (Google Drive, a link
 *  pasted from a Google Sheet cell, any public https image) and only the link is
 *  stored — no bytes in the database, so the shop's data stays small. The
 *  customer's browser loads it straight from the host, lazy, at thumbnail size
 *  on cards and larger in the detail view. */

export interface ItemImageRef {
  id: string;
  /** Ready-to-use src: the external link, or our own /api/public/item-image/<id>. */
  url: string;
  external: boolean;
}

const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/;

/** A Google Drive file id from any of the link shapes people paste:
 *  drive.google.com/file/d/<id>/view, /open?id=, /uc?id=, /thumbnail?id=,
 *  docs.google.com/file/d/<id>, drive.usercontent.google.com/download?id=,
 *  lh3.googleusercontent.com/d/<id>. Null when it is not a Drive file link. */
export function driveFileId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const byPath = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/)?.[1]
    ?? (host.endsWith(".googleusercontent.com") ? url.pathname.match(/^\/d\/([A-Za-z0-9_-]{10,})/)?.[1] : undefined);
  if (byPath && DRIVE_ID.test(byPath)) return byPath;
  if (host === "drive.google.com" || host === "docs.google.com" || host === "drive.usercontent.google.com") {
    const id = url.searchParams.get("id") ?? "";
    if (DRIVE_ID.test(id)) return id;
  }
  return null;
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  return h.includes(":"); // bare IPv6 literal
}

/** Normalize a pasted image link for storage, or null when it cannot be one.
 *  Accepts a Google Sheets =IMAGE("…") formula paste too. A spreadsheet link
 *  itself is not an image and is refused — paste the Drive/image link from the
 *  cell instead. Drive links become the thumbnail endpoint, which serves the
 *  picture directly (the /file/d/…/view page is HTML, not an image) as long as
 *  the file is shared "anyone with the link". */
export function normalizeExternalImageUrl(raw: string): string | null {
  let v = raw.trim();
  const formula = v.match(/^=?IMAGE\(\s*"([^"]+)"/i);
  if (formula) v = formula[1].trim();
  let url: URL;
  try { url = new URL(v); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (isPrivateHost(url.hostname)) return null;
  if (url.hostname === "docs.google.com" && url.pathname.startsWith("/spreadsheets/")) return null;
  const driveId = driveFileId(url);
  if (driveId) return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200`;
  if (url.hostname === "drive.google.com" || url.hostname === "docs.google.com") return null;
  return url.toString();
}

/** The same picture at a card-sized width. Drive thumbnails take sz=w<px>;
 *  googleusercontent takes =w<px>; other hosts are left as stored. */
export function imageThumbUrl(url: string, width: number): string {
  try {
    const u = new URL(url);
    if (u.hostname === "drive.google.com" && u.pathname === "/thumbnail") {
      u.searchParams.set("sz", `w${width}`);
      return u.toString();
    }
    if (u.hostname.endsWith(".googleusercontent.com")) {
      u.pathname = u.pathname.replace(/=w\d+.*$/, "");
      return `${u.toString()}=w${width}`;
    }
  } catch { /* our own /api path: no thumbnail variant */ }
  return url;
}

/** One stored image row as the shop/app should show it. */
export function itemImageRef(row: { id: string; url?: string | null }): ItemImageRef {
  return row.url
    ? { id: row.id, url: row.url, external: true }
    : { id: row.id, url: `/api/public/item-image/${row.id}`, external: false };
}
