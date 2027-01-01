import { Suspense } from "react";
import { SchoolWizard } from "@/components/business/school-wizard";
import { LoadingBlock } from "@/components/business/ui";

export default function DirectorNewSchoolPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SchoolWizard basePath="/director" isAdmin={false} />
    </Suspense>
  );
}
