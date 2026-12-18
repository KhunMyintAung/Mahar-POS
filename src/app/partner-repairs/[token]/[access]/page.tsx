import type { Metadata } from "next";
import { PartnerRepairPortal } from "../PartnerRepairPortal";

export const metadata: Metadata = {
  title: "Partner Repairs",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function NamedPartnerPortalPage({ params }: { params: Promise<{ token: string; access: string }> }) {
  const { token: shop, access } = await params;
  return <PartnerRepairPortal token={access} shop={shop} />;
}
