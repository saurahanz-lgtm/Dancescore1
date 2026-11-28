export const ROLE_LABELS = Object.freeze({
  pending: "Pending approval",
  admin: "Administrator",
  tournamentManager: "Tournament Manager",
  adjudicator: "Adjudicator",
  judge: "Adjudicator",
  coach: "Coach",
  guest: "Public viewer"
});

export const ROLE_PAGES = Object.freeze({
  admin: Object.freeze(["dashboard", "competitions", "categories", "couples", "assignments", "users", "passport", "verification", "judge", "sync", "results", "viewer"]),
  tournamentManager: Object.freeze(["dashboard", "competitions", "categories", "couples", "assignments", "passport", "verification", "results", "viewer"]),
  adjudicator: Object.freeze(["dashboard", "passport", "judge", "sync", "viewer"]),
  coach: Object.freeze(["dashboard", "couples", "passport", "viewer"]),
  guest: Object.freeze(["viewer"])
});

export function normalizeRole(role) {
  return role === "judge" ? "adjudicator" : role;
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || "Pending approval";
}

export function canAccessPage(role, page) {
  return ROLE_PAGES[normalizeRole(role)]?.includes(page) || false;
}

export function canManageEvents(role) {
  return ["admin", "tournamentManager"].includes(normalizeRole(role));
}

export function isAdjudicator(role) {
  return normalizeRole(role) === "adjudicator";
}
