import type { Metadata } from "next";
import { PartnerRepairPortal } from "./PartnerRepairPortal";

export const metadata: Metadata = {
  title: "Partner Repairs",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PartnerPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return token.includes(".") ? <PartnerRepairPortal token={token} /> : <PartnerRepairPortal token="session" shop={token} />;
}
