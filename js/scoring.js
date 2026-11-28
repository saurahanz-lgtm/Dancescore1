const SKATING_PLACES = Object.freeze(["first", "second", "third", "fourth"]);
const AJS_CRITERIA = Object.freeze(["TQ", "MM", "PS", "CP"]);
const BREAKING_CRITERIA = Object.freeze(["technique", "vocabulary", "execution", "musicality", "originality"]);

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function uniqueIds(ids) {
  assert(Array.isArray(ids) && ids.length > 0, "At least one couple is required.");
  assert(ids.every(id => typeof id === "string" && id.length > 0), "Couple IDs must be non-empty strings.");
  assert(new Set(ids).size === ids.length, "Couple IDs must be unique.");
}

function validateJudgeMarks(coupleIds, marksByJudge) {
  const judgeIds = Object.keys(marksByJudge || {});
  assert(judgeIds.length > 0, "At least one judge mark sheet is required.");
  for (const judgeId of judgeIds) {
    const marks = marksByJudge[judgeId];
    assert(marks && typeof marks === "object", `Missing marks for judge ${judgeId}.`);
    const values = coupleIds.map(id => marks[id]);
    assert(values.every(Number.isInteger), `Judge ${judgeId} must rank every couple with an integer.`);
    assert(new Set(values).size === coupleIds.length, `Judge ${judgeId} must not use duplicate ranks.`);
    assert(values.every(value => value >= 1 && value <= coupleIds.length), `Judge ${judgeId} ranks must be between 1 and ${coupleIds.length}.`);
  }
  return judgeIds.length;
}

function chooseSkatingWinner(coupleIds, markListsByCouple, majority, maxRank, chairChoice) {
  let candidates = [...coupleIds];
  for (let threshold = 1; threshold <= maxRank; threshold += 1) {
    const metrics = candidates.map(coupleId => {
      const qualifyingMarks = markListsByCouple[coupleId].filter(mark => mark <= threshold);
      return { coupleId, count: qualifyingMarks.length, sum: qualifyingMarks.reduce((total, mark) => total + mark, 0) };
    }).filter(metric => metric.count >= majority);

    if (metrics.length === 0) continue;
    const mostVotes = Math.max(...metrics.map(metric => metric.count));
    const greaterMajority = metrics.filter(metric => metric.count === mostVotes);
    const lowestSum = Math.min(...greaterMajority.map(metric => metric.sum));
    const nextCandidates = greaterMajority.filter(metric => metric.sum === lowestSum).map(metric => metric.coupleId);
    if (nextCandidates.length === 1) return { winner: nextCandidates[0], threshold };
    candidates = nextCandidates;
  }

  if (chairChoice && candidates.includes(chairChoice)) {
    return { winner: chairChoice, threshold: maxRank, chairmanResolved: true };
  }
  return { winner: null, tiedCoupleIds: candidates, threshold: maxRank };
}

export function calculateSkatingElimination({ coupleIds, recallsByJudge, recallsRequired, chairmanChoices = {} }) {
  uniqueIds(coupleIds);
  assert(Number.isInteger(recallsRequired) && recallsRequired >= 0 && recallsRequired <= coupleIds.length, "Recall quota must be a valid number of couples.");
  const judgeIds = Object.keys(recallsByJudge || {});
  assert(judgeIds.length > 0, "At least one judge recall sheet is required.");
  const recalled = new Set();
  const counts = Object.fromEntries(coupleIds.map(id => [id, 0]));

  for (const judgeId of judgeIds) {
    const selected = recallsByJudge[judgeId];
    assert(Array.isArray(selected) && selected.length === recallsRequired, `Judge ${judgeId} must recall exactly ${recallsRequired} couples.`);
    assert(new Set(selected).size === selected.length, `Judge ${judgeId} has duplicate recalls.`);
    assert(selected.every(id => coupleIds.includes(id)), `Judge ${judgeId} recalled an unknown couple.`);
    selected.forEach(id => {
      counts[id] += 1;
      recalled.add(id);
    });
  }

  const sorted = [...coupleIds].sort((a, b) => counts[b] - counts[a]);
  const automatic = sorted.slice(0, Math.min(recallsRequired, sorted.length));
  const cutoffCount = automatic.length ? counts[automatic[automatic.length - 1]] : null;
  const tiedAtCutoff = cutoffCount === null ? [] : sorted.filter(id => counts[id] === cutoffCount);
  const higher = cutoffCount === null ? [] : sorted.filter(id => counts[id] > cutoffCount);
  let qualified = [...higher];
  let unresolvedTie = [];

  if (qualified.length < recallsRequired) {
    const slots = recallsRequired - qualified.length;
    const tiedSelection = chairmanChoices.cutoff?.filter(id => tiedAtCutoff.includes(id)) || [];
    if (tiedSelection.length === slots) qualified.push(...tiedSelection);
    else if (tiedAtCutoff.length > slots) unresolvedTie = tiedAtCutoff;
    else qualified.push(...tiedAtCutoff);
  } else {
    qualified = automatic;
  }

  return {
    counts,
    qualified,
    eliminated: coupleIds.filter(id => !qualified.includes(id) && !unresolvedTie.includes(id)),
    unresolvedTie,
    status: unresolvedTie.length ? "chairman-review-required" : "complete"
  };
}

export function calculateSkatingDance({ coupleIds, marksByJudge, chairmanChoices = {} }) {
  uniqueIds(coupleIds);
  const judgeCount = validateJudgeMarks(coupleIds, marksByJudge);
  const majority = Math.floor(judgeCount / 2) + 1;
  const markLists = Object.fromEntries(coupleIds.map(id => [id, Object.keys(marksByJudge).map(judgeId => marksByJudge[judgeId][id])]));
  const placements = {};
  const unresolvedTies = [];
  let remaining = [...coupleIds];

  for (let place = 1; place <= coupleIds.length && remaining.length; place += 1) {
    const choice = chooseSkatingWinner(remaining, markLists, majority, coupleIds.length, chairmanChoices[place]);
    if (!choice.winner) {
      unresolvedTies.push({ place, coupleIds: choice.tiedCoupleIds });
      break;
    }
    placements[choice.winner] = place;
    remaining = remaining.filter(id => id !== choice.winner);
  }

  return {
    placements,
    unresolvedTies,
    status: unresolvedTies.length ? "chairman-review-required" : "complete"
  };
}

export function calculateSkatingSummary({ coupleIds, dances, chairmanChoices = {} }) {
  uniqueIds(coupleIds);
  assert(Array.isArray(dances) && dances.length > 0, "At least one dance is required.");
  const danceResults = dances.map(dance => ({
    danceId: dance.danceId,
    ...calculateSkatingDance({ coupleIds, marksByJudge: dance.marksByJudge, chairmanChoices: dance.chairmanChoices })
  }));
  const incompleteDance = danceResults.find(result => result.status !== "complete");
  if (incompleteDance) {
    return { danceResults, placements: {}, unresolvedTies: [{ danceId: incompleteDance.danceId, ...incompleteDance.unresolvedTies[0] }], status: "chairman-review-required" };
  }

  const totals = Object.fromEntries(coupleIds.map(id => [id, danceResults.reduce((sum, dance) => sum + dance.placements[id], 0)]));
  const allJudgeMarks = Object.fromEntries(coupleIds.map(id => [id, dances.flatMap(dance => Object.values(dance.marksByJudge).map(marks => marks[id]))]));
  const judgeMarksPerDance = Object.values(dances[0].marksByJudge).length;
  const majority = Math.floor(judgeMarksPerDance * dances.length / 2) + 1;
  const placements = {};
  const unresolvedTies = [];
  let remaining = [...coupleIds];

  for (let place = 1; place <= coupleIds.length && remaining.length; place += 1) {
    const lowestTotal = Math.min(...remaining.map(id => totals[id]));
    let tied = remaining.filter(id => totals[id] === lowestTotal);

    if (tied.length > 1) {
      const countAtOrAbove = id => danceResults.filter(dance => dance.placements[id] <= place).length;
      const bestCount = Math.max(...tied.map(countAtOrAbove));
      tied = tied.filter(id => countAtOrAbove(id) === bestCount);
      if (tied.length > 1) {
        const qualifyingSum = id => danceResults.reduce((sum, dance) => sum + (dance.placements[id] <= place ? dance.placements[id] : 0), 0);
        const bestSum = Math.min(...tied.map(qualifyingSum));
        tied = tied.filter(id => qualifyingSum(id) === bestSum);
      }
      if (tied.length > 1) {
        const rule11 = chooseSkatingWinner(tied, allJudgeMarks, majority, coupleIds.length, chairmanChoices[place]);
        if (rule11.winner) tied = [rule11.winner];
      }
    }

    if (tied.length !== 1) {
      unresolvedTies.push({ place, coupleIds: tied });
      break;
    }
    placements[tied[0]] = place;
    remaining = remaining.filter(id => id !== tied[0]);
  }

  return {
    danceResults,
    totals,
    placements,
    unresolvedTies,
    status: unresolvedTies.length ? "chairman-review-required" : "complete"
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function validateAjsMarks(coupleId, scores, tolerance) {
  assert(scores && typeof scores === "object", `Missing AJS marks for couple ${coupleId}.`);
  const criterionScores = {};
  for (const criterion of AJS_CRITERIA) {
    const marks = scores[criterion];
    assert(Array.isArray(marks) && marks.length > 0, `${criterion} marks are required for couple ${coupleId}.`);
    assert(marks.every(mark => Number.isFinite(mark) && mark >= 0 && mark <= 10), `${criterion} marks must be between 0 and 10.`);
    const center = median(marks);
    const retained = marks.filter(mark => Math.abs(mark - center) <= tolerance);
    criterionScores[criterion] = {
      average: retained.reduce((sum, mark) => sum + mark, 0) / retained.length,
      excluded: marks.length - retained.length
    };
  }
  return criterionScores;
}

export const AJS_TOLERANCE_DEFAULTS = Object.freeze({ championship: 1.2, worldOpen: 1.5 });

export function calculateAjsRound({ coupleIds, scoresByDance, tolerance, roundType = "final", advancementLimit = null, untieVotes = {} }) {
  uniqueIds(coupleIds);
  assert(Number.isFinite(tolerance) && tolerance > 0, "AJS outlier tolerance must be greater than zero.");
  assert(scoresByDance && Object.keys(scoresByDance).length > 0, "At least one dance score sheet is required.");
  const dances = Object.entries(scoresByDance).map(([danceId, scoresByCouple]) => {
    const scores = {};
    for (const coupleId of coupleIds) {
      scores[coupleId] = validateAjsMarks(coupleId, scoresByCouple[coupleId], tolerance);
    }
    return { danceId, scores };
  });

  const totals = Object.fromEntries(coupleIds.map(id => [id, dances.reduce((sum, dance) => sum + AJS_CRITERIA.reduce((criterionSum, criterion) => criterionSum + dance.scores[id][criterion].average, 0), 0)]));
  const technicalQuality = Object.fromEntries(coupleIds.map(id => [id, dances.reduce((sum, dance) => sum + dance.scores[id].TQ.average, 0)]));
  const sorted = [...coupleIds].sort((a, b) => totals[b] - totals[a] || technicalQuality[b] - technicalQuality[a]);
  const unresolvedTies = [];

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const a = sorted[index], b = sorted[index + 1];
    if (Math.abs(totals[a] - totals[b]) > 1e-9) continue;
    if (roundType === "final" && Math.abs(technicalQuality[a] - technicalQuality[b]) > 1e-9) continue;
    const atCutoff = advancementLimit && index < advancementLimit && index + 1 >= advancementLimit;
    if (atCutoff && (roundType === "quarterfinal" || roundType === "semifinal")) {
      if ((untieVotes[a] || 0) === (untieVotes[b] || 0)) unresolvedTies.push({ coupleIds: [a, b], requires: "adjudicator-untie-vote" });
      else if ((untieVotes[a] || 0) < (untieVotes[b] || 0)) [sorted[index], sorted[index + 1]] = [b, a];
    } else {
      unresolvedTies.push({ coupleIds: [a, b], requires: "chairman-review" });
    }
  }

  return {
    dances: dances.map(dance => ({ danceId: dance.danceId, scores: dance.scores })),
    totals,
    technicalQuality,
    ranking: sorted,
    unresolvedTies,
    status: unresolvedTies.length ? "review-required" : "complete"
  };
}

function validateBreakingBallots(coupleIds, ballotsByJudge) {
  assert(coupleIds.length === 2, "A Breaking battle must have exactly two couples.");
  const judgeIds = Object.keys(ballotsByJudge || {});
  assert(judgeIds.length > 0, "At least one Breaking judge ballot is required.");
  for (const judgeId of judgeIds) {
    for (const criterion of BREAKING_CRITERIA) {
      assert(coupleIds.includes(ballotsByJudge[judgeId]?.[criterion]), `Judge ${judgeId} must select one battle participant for ${criterion}.`);
    }
  }
  return judgeIds;
}

function calculateBreakingVotes(coupleIds, ballotsByJudge) {
  const judgeIds = validateBreakingBallots(coupleIds, ballotsByJudge);
  const scoreByCouple = Object.fromEntries(coupleIds.map(id => [id, 0]));
  const criteria = {};
  for (const criterion of BREAKING_CRITERIA) {
    const votes = Object.fromEntries(coupleIds.map(id => [id, 0]));
    judgeIds.forEach(judgeId => { votes[ballotsByJudge[judgeId][criterion]] += 1; });
    for (const coupleId of coupleIds) scoreByCouple[coupleId] += votes[coupleId] / judgeIds.length * 20;
    criteria[criterion] = votes;
  }
  const ranking = [...coupleIds].sort((a, b) => scoreByCouple[b] - scoreByCouple[a]);
  return { scoreByCouple, criteria, ranking, tied: Math.abs(scoreByCouple[ranking[0]] - scoreByCouple[ranking[1]]) <= 1e-9 };
}

export function calculateBreakingBattle({ coupleIds, ballotsByJudge, tieBreakBallotsByJudge = null }) {
  uniqueIds(coupleIds);
  assert(coupleIds.length === 2, "A Breaking battle must have exactly two couples.");
  const initial = calculateBreakingVotes(coupleIds, ballotsByJudge);
  if (!initial.tied) return { ...initial, status: "complete", tieBreakRequired: false };
  if (!tieBreakBallotsByJudge) {
    return { ...initial, status: "tie-break-battle-required", tieBreakRequired: true };
  }
  const tieBreak = calculateBreakingVotes(coupleIds, tieBreakBallotsByJudge);
  return {
    ...initial,
    tieBreak,
    ranking: tieBreak.ranking,
    scoreByCouple: tieBreak.scoreByCouple,
    criteria: tieBreak.criteria,
    status: tieBreak.tied ? "chairman-review-required" : "complete",
    tieBreakRequired: true
  };
}
