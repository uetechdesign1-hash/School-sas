type FeeStructure = {
  id: string;
  academic_year_id: string;
  class_id: string | null;
  active: boolean;
};

type FeeStructureItem = {
  fee_structure_id: string;
  fee_category_id: string | null;
  amount: number | null;
  frequency: string | null;
  mandatory: boolean;
};

const FREQUENCY_MULTIPLIER: Record<string, number> = {
  one_time: 1,
  annual: 1,
  monthly: 12,
  quarterly: 4,
  half_yearly: 2,
};

function round2(amount: number) {
  return Math.round((Number(amount) || 0) * 100) / 100;
}

export function calculateMissingMandatoryFees(
  academicYearId: string,
  classId: string | null,
  structures: FeeStructure[],
  items: FeeStructureItem[],
  assignedCategoryIds: ReadonlySet<string>,
) {
  if (!classId) return 0;

  const yearStructures = structures.filter(
    (structure) =>
      structure.active && structure.academic_year_id === academicYearId,
  );
  const structure =
    yearStructures.find((candidate) => candidate.class_id === classId) ||
    yearStructures.find((candidate) => candidate.class_id === null);
  if (!structure) return 0;

  return round2(
    items
      .filter(
        (item) =>
          item.fee_structure_id === structure.id &&
          item.mandatory &&
          item.fee_category_id &&
          !assignedCategoryIds.has(item.fee_category_id),
      )
      .reduce((total, item) => {
        const frequency = String(item.frequency || "").toLowerCase();
        return (
          total +
          Math.max(Number(item.amount || 0), 0) *
            (FREQUENCY_MULTIPLIER[frequency] || 1)
        );
      }, 0),
  );
}

export function calculateFeeReportRowTotals(
  billedNetAssigned: number,
  concession: number,
  collected: number,
  missingMandatoryFees: number,
  active: boolean,
) {
  const assigned = round2(
    Math.max(
      billedNetAssigned + concession + missingMandatoryFees,
      0,
    ),
  );
  return {
    assigned,
    pending: active
      ? round2(Math.max(assigned - concession - collected, 0))
      : 0,
  };
}
