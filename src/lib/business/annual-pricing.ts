export type AnnualPricingData = {
  students: { min_students: number; max_students: number; plan1: number; plan2: number; plan3: number; both: number; all_plans: number }[];
  buses: { min_buses: number; max_buses: number; price: number }[];
};

export function annualPrice(value: number) {
  return `₹${value.toLocaleString("en-IN")}`;
}

export function strengthRange(min: number, max: number) {
  return `${min.toLocaleString("en-IN")}–${max.toLocaleString("en-IN")}`;
}
