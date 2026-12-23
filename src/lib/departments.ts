import { db } from "@/lib/db";

export const DEFAULT_DEPARTMENTS = ["Purchasing", "Finance", "Legal", "IT", "Operations", "Production", "Quality", "Logistics", "Sales", "Marketing", "Human resources", "Engineering", "Management", "Facilities"];

// Adds the standard departments to each company once (admins can add more).
export async function ensureDefaultDepartments(tenantId: string, companyIds: string[]) {
  for (const companyId of companyIds) {
    if (await db.department.count({ where: { companyId } }) >= DEFAULT_DEPARTMENTS.length) continue;
    await db.department.createMany({ data: DEFAULT_DEPARTMENTS.map((name) => ({ tenantId, companyId, name })), skipDuplicates: true });
  }
}
