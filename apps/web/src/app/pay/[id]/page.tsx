import { PayClient } from "@/components/PayClient";

export default async function PayInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PayClient invoiceId={id} />;
}
