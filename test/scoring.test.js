import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateAjsRound,
  calculateBreakingBattle,
  calculateSkatingDance,
  calculateSkatingElimination,
  calculateSkatingSummary
} from "../js/scoring.js";

test("Skating ranks unique judge marks with Rule 5 majority", () => {
  const result = calculateSkatingDance({
    coupleIds: ["A", "B", "C"],
    marksByJudge: {
      J1: { A: 1, B: 2, C: 3 },
      J2: { A: 1, B: 3, C: 2 },
      J3: { A: 2, B: 1, C: 3 }
    }
  });
  assert.equal(result.placements.A, 1);
  assert.equal(result.placements.B, 2);
  assert.equal(result.placements.C, 3);
  assert.equal(result.status, "complete");
});

test("Skating refuses duplicate ranks and marks unresolved ties", () => {
  assert.throws(() => calculateSkatingDance({
    coupleIds: ["A", "B"],
    marksByJudge: { J1: { A: 1, B: 1 } }
  }), /duplicate ranks/);

  const tie = calculateSkatingDance({
    coupleIds: ["A", "B"],
    marksByJudge: { J1: { A: 1, B: 2 }, J2: { A: 2, B: 1 } }
  });
  assert.equal(tie.status, "chairman-review-required");
  assert.deepEqual(tie.unresolvedTies[0].coupleIds, ["A", "B"]);
});

test("Skating elimination requires exact recall quota and flags cutoff ties", () => {
  const result = calculateSkatingElimination({
    coupleIds: ["A", "B", "C"],
    recallsRequired: 1,
    recallsByJudge: { J1: ["A"], J2: ["B"] }
  });
  assert.equal(result.status, "chairman-review-required");
  assert.deepEqual(result.unresolvedTie, ["A", "B"]);
  const resolved = calculateSkatingElimination({
    coupleIds: ["A", "B", "C"],
    recallsRequired: 1,
    recallsByJudge: { J1: ["A"], J2: ["B"] },
    chairmanChoices: { cutoff: ["B"] }
  });
  assert.deepEqual(resolved.qualified, ["B"]);
  assert.equal(resolved.status, "complete");
  assert.throws(() => calculateSkatingElimination({
    coupleIds: ["A", "B"],
    recallsRequired: 1,
    recallsByJudge: { J1: ["A", "B"] }
  }), /exactly 1/);
});

test("Skating multi-dance summary adds placements and preserves unresolved tie handling", () => {
  const result = calculateSkatingSummary({
    coupleIds: ["A", "B", "C"],
    dances: [
      { danceId: "waltz", marksByJudge: { J1: { A: 1, B: 2, C: 3 }, J2: { A: 1, B: 3, C: 2 }, J3: { A: 2, B: 1, C: 3 } } },
      { danceId: "tango", marksByJudge: { J1: { A: 2, B: 1, C: 3 }, J2: { A: 2, B: 1, C: 3 }, J3: { A: 1, B: 2, C: 3 } } }
    ]
  });
  assert.equal(result.status, "complete");
  assert.equal(result.placements.A, 1);
  assert.equal(result.totals.A, 3);
});

test("Skating chairman decision resolves a tied final placement", () => {
  const result = calculateSkatingDance({
    coupleIds: ["A", "B"],
    marksByJudge: { J1: { A: 1, B: 2 }, J2: { A: 2, B: 1 } },
    chairmanChoices: { 1: "B" }
  });
  assert.equal(result.placements.B, 1);
  assert.equal(result.placements.A, 2);
  assert.equal(result.status, "complete");
});

test("AJS drops marks outside the median tolerance and ranks by component averages", () => {
  const result = calculateAjsRound({
    coupleIds: ["A", "B"],
    tolerance: 1.2,
    scoresByDance: {
      waltz: {
        A: { TQ: [8, 8.1, 3], MM: [8, 8, 8], PS: [8, 8, 8], CP: [8, 8, 8] },
        B: { TQ: [7, 7, 7], MM: [7, 7, 7], PS: [7, 7, 7], CP: [7, 7, 7] }
      }
    }
  });
  assert.equal(result.dances[0].scores.A.TQ.excluded, 1);
  assert.equal(result.ranking[0], "A");
});

test("AJS leaves cutoff ties unresolved until adjudicator votes", () => {
  const scores = {
    waltz: {
      A: { TQ: [8], MM: [8], PS: [8], CP: [8] },
      B: { TQ: [8], MM: [8], PS: [8], CP: [8] }
    }
  };
  assert.equal(calculateAjsRound({
    coupleIds: ["A", "B"], tolerance: 1.2, scoresByDance: scores, roundType: "semifinal", advancementLimit: 1
  }).status, "review-required");
  assert.equal(calculateAjsRound({
    coupleIds: ["A", "B"], tolerance: 1.2, scoresByDance: scores, roundType: "semifinal", advancementLimit: 1, untieVotes: { A: 2, B: 1 }
  }).ranking[0], "A");
});

test("Breaking tie invokes one tiebreak round", () => {
  const criteria = ["technique", "vocabulary", "execution", "musicality", "originality"];
  const ballots = {
    J1: Object.fromEntries(criteria.map(criterion => [criterion, "A"])),
    J2: Object.fromEntries(criteria.map(criterion => [criterion, "B"]))
  };
  const result = calculateBreakingBattle({ coupleIds: ["A", "B"], ballotsByJudge: ballots });
  assert.equal(result.status, "tie-break-battle-required");
  assert.equal(result.tieBreakRequired, true);
  const tiebreak = calculateBreakingBattle({
    coupleIds: ["A", "B"],
    ballotsByJudge: ballots,
    tieBreakBallotsByJudge: {
      J1: Object.fromEntries(criteria.map(criterion => [criterion, "A"])),
      J2: Object.fromEntries(criteria.map(criterion => [criterion, "A"]))
    }
  });
  assert.equal(tiebreak.status, "complete");
  assert.equal(tiebreak.ranking[0], "A");
});
