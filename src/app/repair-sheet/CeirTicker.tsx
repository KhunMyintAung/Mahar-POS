import styles from "./CeirTicker.module.css";

const NOTICE = "📱 ဖုန်းမှာ CEIR စစ်လို့ ရပြီ · စစ်ကြည့်ရန် →";
const COPIES = [0, 1, 2, 3];

/** Phone and tablet notice for CEIR Checker. Hidden from xl up, where the side banners show. */
export default function CeirTicker() {
  return (
    <a
      href="https://ceir.maharshwe.shop"
      target="_blank"
      rel="noopener"
      className="sticky top-0 z-50 flex h-[34px] items-center gap-2 overflow-hidden bg-gradient-to-r from-[#0b3d2e] to-[#12905f] px-2 text-[13px] leading-none text-white xl:hidden"
    >
      <span className="shrink-0 rounded-full bg-amber-400 px-2 py-[3px] text-[10px] font-extrabold tracking-wide text-[#1c1206]">
        CEIR
      </span>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className={styles.track}>
          <span className={styles.group}>
            {COPIES.map((i) => (
              <span key={i}>{NOTICE}</span>
            ))}
          </span>
          <span className={styles.group} aria-hidden="true">
            {COPIES.map((i) => (
              <span key={i}>{NOTICE}</span>
            ))}
          </span>
        </span>
      </span>
    </a>
  );
}
