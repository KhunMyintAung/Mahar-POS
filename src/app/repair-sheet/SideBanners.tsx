/** Partner banners on both sides of the repair sheet (wide screens only, where the
 *  sheet leaves empty margins). Left: CEIR Checker. Right: Mahar Mini POS. */
export default function SideBanners() {
  const base =
    "fixed top-1/2 z-40 hidden w-[150px] -translate-y-1/2 flex-col items-center gap-2 rounded-2xl bg-gradient-to-b from-[#0b3d2e] via-[#0d5c40] to-[#12905f] px-3.5 py-6 text-center text-[#eafff3] shadow-xl transition hover:scale-[1.03] xl:flex";
  return (
    <>
      <a href="https://ceir.maharshwe.shop" target="_blank" rel="noopener" className={`${base} left-4`}>
        <strong className="text-lg">CEIR Checker</strong>
        <span className="text-sm leading-relaxed">ဖုန်းအခွန်ဈေးနှုန်း စစ်ဆေးရန်</span>
        <small className="text-[11px] text-[#c9ecdb]">Powered by Mahar POS</small>
        <em className="mt-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-extrabold not-italic text-[#1c1206]">
          စစ်ကြည့်ရန် →
        </em>
      </a>
      <a href="https://app.maharpos.shop/register" target="_blank" rel="noopener" className={`${base} right-4`}>
        <strong className="text-lg">Mahar Mini POS</strong>
        <span className="text-sm leading-relaxed">ရောင်းအား၊ ကုန်ပစ္စည်း၊ ဖုန်းပြင်စာရင်း — ဖုန်းထဲမှာ</span>
        <small className="text-[11px] text-[#c9ecdb]">အခြေခံ အခမဲ့</small>
        <em className="mt-1.5 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-extrabold not-italic text-[#1c1206]">
          အခမဲ့ သုံးရန် →
        </em>
      </a>
    </>
  );
}
