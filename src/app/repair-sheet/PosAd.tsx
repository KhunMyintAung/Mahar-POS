import { MaharLogo } from "@/components/MaharLogo";

/** Every shop's repair page ends with this: the shops reading it are the kind of small
 *  phone shop Mahar Mini POS is made for. */
export default function PosAd() {
  return (
    <aside className="mt-4 flex flex-wrap items-center gap-2 rounded border border-brand-200 bg-brand-50 px-2.5 py-2 text-xs dark:border-brand-900 dark:bg-brand-950/40">
      <MaharLogo size={28} alt="" className="rounded bg-white" />
      <p className="min-w-0 flex-1">
        <b>Mahar Mini POS</b> <span className="text-gray-500">· ကြော်ငြာ</span>
        <br />
        <span className="text-gray-600 dark:text-gray-300">ရောင်းအား၊ ကုန်ပစ္စည်း၊ အကြွေး၊ ဖုန်းပြင်ဆင်ခ စာရင်း — ဖုန်းထဲမှာ အခမဲ့</span>
      </p>
      <a href="https://app.maharpos.shop/register" className="rounded bg-brand-600 px-2.5 py-1.5 font-semibold text-white hover:bg-brand-700">
        အခမဲ့ သုံးရန်
      </a>
    </aside>
  );
}
