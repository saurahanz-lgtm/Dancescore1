import test from "node:test";
import assert from "node:assert/strict";
import { canAccessPage, canManageEvents, isAdjudicator, normalizeRole, roleLabel } from "../js/roles.js";

test("one account role maps to a distinct panel and least-privilege page set", () => {
  assert.deepEqual(
    ["admin", "tournamentManager", "adjudicator", "coach"].map(role => canAccessPage(role, "dashboard")),
    [true, true, true, true]
  );
  assert.equal(canAccessPage("admin", "users"), true);
  assert.equal(canAccessPage("tournamentManager", "users"), false);
  assert.equal(canAccessPage("tournamentManager", "results"), true);
  assert.equal(canAccessPage("adjudicator", "judge"), true);
  assert.equal(canAccessPage("adjudicator", "competitions"), false);
  assert.equal(canAccessPage("coach", "couples"), true);
  assert.equal(canAccessPage("coach", "assignments"), false);
});

test("manager permissions and legacy judge profiles resolve consistently", () => {
  assert.equal(canManageEvents("admin"), true);
  assert.equal(canManageEvents("tournamentManager"), true);
  assert.equal(canManageEvents("coach"), false);
  assert.equal(isAdjudicator("adjudicator"), true);
  assert.equal(isAdjudicator("judge"), true);
  assert.equal(normalizeRole("judge"), "adjudicator");
  assert.equal(roleLabel("adjudicator"), "Adjudicator");
  assert.equal(roleLabel("guest"), "Public viewer");
});
