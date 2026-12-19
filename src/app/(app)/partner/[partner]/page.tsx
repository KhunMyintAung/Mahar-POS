import { PartnerShopsPreview } from "../../repairs/partners/PartnerShopsPreview";

export default async function PartnerPage({ params }: { params: Promise<{ partner: string }> }) {
  const { partner } = await params;
  return <PartnerShopsPreview initialPartnerSlug={partner.toLowerCase()} />;
}
