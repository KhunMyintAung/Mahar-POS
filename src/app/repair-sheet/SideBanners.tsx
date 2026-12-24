/** Partner banners on both sides of the repair sheet (wide screens only, where the
 *  sheet leaves empty margins). Left: CEIR Checker. Right: Mahar Mini POS.
 *  Width fills the leftover side space beside the centered content, with a ~12px gap. */
export default function SideBanners({ contentMaxWidth }: { contentMaxWidth: 768 | 1024 }) {
  const widthClass =
    contentMaxWidth === 1024
      ? "w-[calc((100vw-1024px)/2-6px)]"
      : "w-[calc((100vw-768px)/2-6px)]";
  const base =
    `fixed top-1/2 z-40 hidden ${widthClass} -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-[#a9dcc0] bg-gradient-to-b from-[#f1fbf5] via-[#dcf3e6] to-[#c3e9d4] px-3 py-5 text-center text-[#0b3d2e] shadow-lg transition hover:brightness-[0.98] xl:flex`;
  return (
    <>
      <a href="https://ceir.maharshwe.shop" target="_blank" rel="noopener" className={`${base} left-[10px]`}>
        <strong className="text-lg leading-snug">CEIR Checker</strong>
        <span className="text-sm leading-relaxed">ဖုန်းအခွန်ဈေးနှုန်း စစ်ဆေးရန်</span>
        <small className="text-[11px] text-[#2f6f52]">Powered by Mahar POS</small>
        <em className="mt-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-extrabold not-italic text-[#1c1206]">
          စစ်ကြည့်ရန် →
        </em>
      </a>
      <a href="https://app.maharpos.shop/register" target="_blank" rel="noopener" className={`${base} right-[10px]`}>
        <strong className="text-lg leading-snug">Mahar Mini POS</strong>
        <span className="text-sm leading-relaxed">ရောင်းအား၊ ကုန်ပစ္စည်း၊ ဖုန်းပြင်စာရင်း — ဖုန်းထဲမှာ</span>
        <small className="text-[11px] text-[#2f6f52]">အခြေခံ အခမဲ့</small>
        <em className="mt-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-extrabold not-italic text-[#1c1206]">
          အခမဲ့ သုံးရန် →
        </em>
      </a>
    </>
  );
}
