import { Landing } from "@/components/landing";

export default async function PartnerPage({ params }: PageProps<"/p/[code]">) {
  const { code } = await params;
  return <Landing code={code} slug={null} />;
}
