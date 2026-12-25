import CeirTicker from "./CeirTicker";

export default function RepairSheetLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <CeirTicker />
      {children}
    </>
  );
}
