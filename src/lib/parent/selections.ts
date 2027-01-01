export type ParentSelectionParams = {
  school?: string | string[];
  schoolId?: string | string[];
  child?: string | string[];
  studentId?: string | string[];
};

export function parseParentSelection(params: ParentSelectionParams) {
  const { school, schoolId, child, studentId } = params;
  if ((school !== undefined && (typeof school !== "string" || !school)) ||
      (schoolId !== undefined && (typeof schoolId !== "string" || !schoolId)) ||
      (child !== undefined && (typeof child !== "string" || !child)) ||
      (studentId !== undefined && (typeof studentId !== "string" || !studentId)) ||
      (school !== undefined && schoolId !== undefined && school !== schoolId) ||
      (child !== undefined && studentId !== undefined && child !== studentId)) {
    return null;
  }
  return {
    school: school ?? schoolId,
    child: child ?? studentId,
  };
}
