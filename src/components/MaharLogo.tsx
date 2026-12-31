import Image from "next/image";
import { isNewYearSeason } from "@/lib/newYear";
import maharMark from "../../public/mahar-mark.png";

/** Public URL of the full Mahar POS logo, used where a stable path is required
 *  (for example the service worker precache and generated print documents). */
export const MAHAR_LOGO_SRC = "/mahar-pos-logo.png";

/** Party hat drawn over the logo's top-right corner during the New Year theme. */
function PartyHat({ size }: { size: number }) {
  const w = Math.max(16, Math.round(size * 0.62));
  return (
    <svg
      aria-hidden
      viewBox="0 0 48 40"
      width={w}
      height={Math.round(w * 0.83)}
      className="pointer-events-none absolute -right-[4%] -top-[24%] z-20 rotate-[16deg] overflow-visible drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]"
    >
      <path d="M8 34 L24 4 L38 32 Z" fill="#F7941D" stroke="rgba(146,64,14,0.35)" strokeWidth="1" />
      <path d="M14 24 L33 22 L36 29 L11 31 Z" fill="#12A150" opacity="0.9" />
      <circle cx="20" cy="18" r="2" fill="#fff" />
      <circle cx="27" cy="27" r="1.8" fill="#FBBF24" />
      <circle cx="24" cy="4" r="4" fill="#FBBF24" stroke="rgba(0,0,0,0.18)" strokeWidth="1" />
      <rect x="3" y="30" width="30" height="8" rx="4" transform="rotate(-8 18 34)" fill="#fff" stroke="rgba(0,0,0,0.22)" strokeWidth="1.2" />
    </svg>
  );
}

/**
 * Icon-only mark (green/orange, no wordmark) — the real transparent PNG file
 * (public/mahar-mark.png), imported statically so Next emits it with the hashed
 * static assets; a deployment that misses the public copy can no longer leave
 * the login/create logo as a broken image. Rendered with no background box of
 * its own, so the PNG's transparency shows instead of a white square; a caller
 * that wants a tile passes its own bg class.
 */
export function MaharLogo({ size, className, alt = "Mahar POS", festive = true }: { size: number; className?: string; alt?: string; festive?: boolean }) {
  return (
    <span
      className={`relative inline-flex aspect-square shrink-0 items-center justify-center overflow-visible leading-none ${className ?? ""}`}
      style={{ width: size, height: size, minWidth: size, minHeight: size, maxWidth: size, maxHeight: size }}
    >
      <span className="absolute inset-0 aspect-square overflow-hidden rounded-[inherit]">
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
      {festive && isNewYearSeason() && <PartyHat size={size} />}
    </span>
  );
}
