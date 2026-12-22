import Image from "next/image";
import { isChristmasSeason } from "@/lib/christmas";
import maharMark from "../../public/mahar-mark.png";

export const MAHAR_LOGO_SRC = "/mahar-pos-logo.png";
/** Icon-only mark (green/orange, no wordmark) — fills a square box without cropping,
 *  so it stays clearly visible on white cards and in dark mode alike. Import it
 *  statically (the file also lives at public/mahar-mark.png) so Next emits it with
 *  the hashed static assets; a deployment that misses the public copy can no longer
 *  leave the login logo as a broken image. */

/** Santa hat drawn over the logo's top-right corner during the Christmas theme. */
function SantaHat({ size }: { size: number }) {
  const w = Math.max(16, Math.round(size * 0.62));
  return (
    <svg
      aria-hidden
      viewBox="0 0 48 40"
      width={w}
      height={Math.round(w * 0.83)}
      className="pointer-events-none absolute -right-[4%] -top-[24%] z-20 rotate-[16deg] overflow-visible drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]"
    >
      <path d="M6 32 C8 16 20 6 34 4 C30 12 32 18 38 22 C30 24 24 30 22 34 Z" fill="#D92323" stroke="rgba(120,10,10,0.35)" strokeWidth="1" />
      <circle cx="38" cy="23" r="5" fill="#fff" stroke="rgba(0,0,0,0.22)" strokeWidth="1.2" />
      <rect x="3" y="30" width="30" height="8" rx="4" transform="rotate(-8 18 34)" fill="#fff" stroke="rgba(0,0,0,0.22)" strokeWidth="1.2" />
    </svg>
  );
}

export function MaharLogo({ size, className, alt = "Mahar POS", festive = true }: { size: number; className?: string; alt?: string; festive?: boolean }) {
  return (
    <span
      className={`relative inline-flex aspect-square shrink-0 items-center justify-center overflow-visible leading-none ${className ?? ""}`}
      style={{ width: size, height: size, minWidth: size, minHeight: size, maxWidth: size, maxHeight: size }}
    >
      <span className="absolute inset-0 aspect-square overflow-hidden rounded-[inherit] bg-white ring-1 ring-black/5 dark:ring-white/10">
        <Image
          src={maharMark}
          alt={alt}
          width={size}
          height={size}
          loading="eager"
          unoptimized
          className="block aspect-square h-full w-full object-contain"
          style={{ width: size, height: size }}
        />
      </span>
      {festive && isChristmasSeason() && <SantaHat size={size} />}
    </span>
  );
}
