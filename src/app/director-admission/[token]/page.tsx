import { DirectorPublicAdmissions } from "@/components/business/director-public-admissions";

export const dynamic = "force-dynamic";

export default async function DirectorPublicAdmissionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <DirectorPublicAdmissions token={token} />;
}
