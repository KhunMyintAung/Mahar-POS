/** Floating Ask QUICK button on repair-sheet pages; opens CEIR Checker
 *  with the Ask QUICK chat auto-opened (?ask=1). */
export default function AskQuick() {
  return (
    <a
      href="https://ceir.maharshwe.shop/?ask=1"
      target="_blank"
      rel="noopener"
      className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-[#0b3d2e] px-4 py-3 text-sm font-extrabold text-white shadow-xl transition hover:brightness-125"
    >
      <span aria-hidden>💬</span> Ask QUICK
    </a>
  );
}
