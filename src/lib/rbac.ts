export type UserRole =
  | "user"
  | "instructor"
  | "trainer"
  | "trainee"
  | "guest"
  | "admin"
  | "super_admin";

export const PERMISSIONS = {
  leads: ["admin", "super_admin"],
  dashboard: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  python_lab: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  sql_lab: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  eda: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  automl: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  autodl: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  autonlp: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  genai: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  agentic_ai: [
    "user",
    "instructor",
    "admin",
    "super_admin",
  ],

  crm: [
    "admin",
    "super_admin",
  ],

  user_management: [
    "super_admin",
  ],

  platform: [
    "super_admin",
  ],

  // Granted explicitly per user/organization in NxZenAI; Super Admin always has it.
  industrial_suite: [
    "super_admin",
  ],
} as const;

export function canAccess(
  role: UserRole | undefined,
  module: keyof typeof PERMISSIONS,
  effectiveModules?: readonly string[],
) {
  if (!role) return false;

  if (effectiveModules) return effectiveModules.includes(module);

  return (PERMISSIONS[module] as readonly UserRole[]).includes(role);
}

export function isAdmin(
  role?: UserRole
) {
  return (
    role === "admin" ||
    role === "super_admin"
  );
}

export function isSuperAdmin(
  role?: UserRole
) {
  return role === "super_admin";
}

export function isInstructor(
  role?: UserRole
) {
  return (
    role === "instructor" || role === "trainer" ||
    role === "admin" ||
    role === "super_admin"
  );
}
