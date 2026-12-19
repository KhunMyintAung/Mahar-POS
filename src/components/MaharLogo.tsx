import Image from "next/image";

export const MAHAR_LOGO_SRC = "/mahar-pos-logo.png";

export function MaharLogo({ size, className, alt = "Mahar POS" }: { size: number; className?: string; alt?: string }) {
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${className ?? ""}`} style={{ width: size, height: size }}>
      <Image src={MAHAR_LOGO_SRC} alt={alt} width={size} height={size} loading="eager" unoptimized className="scale-[1.8] object-contain" />
    </span>
  );
}
