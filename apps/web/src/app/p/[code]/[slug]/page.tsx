import { Landing } from "@/components/landing";

export default async function PartnerClipPage({ params }: PageProps<"/p/[code]/[slug]">) {
  const { code, slug } = await params;
  return <Landing code={code} slug={slug} />;
}
