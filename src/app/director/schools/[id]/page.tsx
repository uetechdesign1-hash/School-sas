import { DirectorBranchReport } from "@/components/business/director-branch-report";

export default async function DirectorSchoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DirectorBranchReport key={id} schoolId={id} />;
}
