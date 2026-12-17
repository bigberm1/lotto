import fs from 'fs';
import path from 'path';
import {
  sanitizeBpHistory,
  extractChronologicalOutcomesFromBeadRoad,
  predictNextOutcome,
  evaluateFormula,
  evaluateAllFormulas,
  FORMULA_IDS,
  FORMULA_METADATA,
} from '../src/formulaEngine.ts';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

console.log('=== TEST 1: Sanitization & Tie Filtering ===');
const mixedInput = ['B', 'P', 'T', 'B6', 'BP', 'P7', 'PP', 'TIE', null, 'T', 'B'];
const sanitized = sanitizeBpHistory(mixedInput);
console.log('Sanitized output:', sanitized);
assert(
  JSON.stringify(sanitized) === JSON.stringify(['B', 'P', 'B', 'B', 'P', 'P', 'B']),
  'Sanitization must filter ties and normalize B/P variations'
);
console.log('✔ Sanitization passed');

console.log('\n=== TEST 2: Edge Cases (Empty, Ties-only, < 6 hands, Exact 6, Shuffle) ===');
const emptyRes = evaluateFormula([], 1);
assert(emptyRes.statusRoom === '0', 'empty should have statusRoom "0"');
assert(emptyRes.nextStep === null, 'empty should have nextStep null');
assert(emptyRes.nextStepLabel === 'SHUFFLE', 'empty should have nextStepLabel SHUFFLE');
assert(emptyRes.percenWin === 0, 'empty should have percenWin 0');
assert(emptyRes.tobCurrent === 0, 'empty should have tobCurrent 0');
assert(emptyRes.historyGraph.length === 0 && emptyRes.historyStatus.length === 0, 'empty histories');
assert(emptyRes.isHotRoom === false, 'empty isHotRoom false');

const tiesOnly = sanitizeBpHistory(['T', 'T', 'T', 'T', 'T', 'T', 'T']);
assert(tiesOnly.length === 0, 'ties-only should sanitize to empty array');
const tiesRes = evaluateFormula(tiesOnly, 2);
assert(tiesRes.statusRoom === '0' && tiesRes.nextStepLabel === 'SHUFFLE', 'ties-only acts as empty');

const short = sanitizeBpHistory(['B', 'P', 'T', 'B', 'P', 'T']);
const evalShort = evaluateFormula(short, 1);
assert(evalShort.statusRoom === '1', '1-5 hands should have statusRoom "1"');
assert(evalShort.nextStep === null, 'nextStep should be null when < 6 hands');
assert(evalShort.nextStepLabel === 'WAIT', 'nextStepLabel should be WAIT when < 6 hands');
assert(evalShort.percenWin === 0, 'percenWin should be 0 when < 6 hands');
assert(evalShort.tobCurrent === 0, 'tobCurrent should be 0 when < 6 hands');
assert(evalShort.isHotRoom === false, 'isHotRoom should be false when < 6 hands');

const exact6 = sanitizeBpHistory(['B', 'P', 'B', 'P', 'B', 'P']);
const evalExact6 = evaluateFormula(exact6, 1);
assert(evalExact6.statusRoom === '1', 'exact 6 hands should have statusRoom "1"');
assert(evalExact6.historyGraph.length === 0, 'exact 6 hands has 0 simulated hands');
assert(evalExact6.historyStatus.length === 0, 'exact 6 hands has 0 status rounds');
assert(evalExact6.percenWin === 100, 'exact 6 hands with 0 rounds defaults percenWin to 100');
assert(evalExact6.nextStep === '0' || evalExact6.nextStep === '2', 'exact 6 hands produces nextStep');

const shuffleWithData = evaluateFormula(exact6, 1, true);
assert(shuffleWithData.statusRoom === '0' && shuffleWithData.nextStepLabel === 'SHUFFLE', 'isShuffle flag overrides to SHUFFLE');
console.log('✔ Edge cases passed');

console.log('\n=== TEST 3: Formula 1 Logic (Mean-Reversion Guard + Momentum) ===');
// Ratio > 0.60 Banker -> predicts P
const heavyBanker = ['B', 'B', 'B', 'B', 'B', 'B', 'P', 'B', 'B', 'B']; // 9 B out of 10 = 90%
assert(predictNextOutcome(heavyBanker as any, 1, 0) === 'P', 'F1: heavy Banker should return P');

// Ratio < 0.40 Banker -> predicts B
const heavyPlayer = ['P', 'P', 'P', 'P', 'P', 'P', 'B', 'P', 'P', 'P']; // 1 B out of 10 = 10%
assert(predictNextOutcome(heavyPlayer as any, 1, 0) === 'B', 'F1: heavy Player should return B');

// Balanced (50%) with 2 B in last 3 -> predicts B
const balancedB = ['P', 'P', 'P', 'B', 'B', 'B', 'P', 'P', 'B', 'B']; // 5 B out of 10 = 50%, last 3: P, B, B (2 B)
assert(predictNextOutcome(balancedB as any, 1, 0) === 'B', 'F1: balanced with 2 B in last 3 should return B');
console.log('✔ Formula 1 logic passed');

console.log('\n=== TEST 4: Formula 2 Logic (Anti-Trend & Chop Specialist) ===');
// Normal: predicts opposite of last
assert(predictNextOutcome(['B', 'P', 'B'] as any, 2, 0) === 'P', 'F2: opposite of B should be P');
assert(predictNextOutcome(['B', 'B', 'P'] as any, 2, 1) === 'B', 'F2: opposite of P should be B');
// Deep tob >= 3: follows trend (escapes)
assert(predictNextOutcome(['P', 'P', 'B'] as any, 2, 3) === 'B', 'F2 deep tob: should follow last1 (B)');
assert(predictNextOutcome(['B', 'B', 'P'] as any, 2, 4) === 'P', 'F2 deep tob: should follow last1 (P)');
console.log('✔ Formula 2 logic passed');

console.log('\n=== TEST 5: Formula 3 Logic (4-Gram Pattern & Fallbacks) ===');
// Pattern: B P B P followed by B in history
const patternData = ['B', 'P', 'B', 'P', 'B', 'P', 'B', 'P', 'B', 'P'];
// index 0..3: B, P, B, P -> index 4 is B.
// index 2..5: B, P, B, P -> index 6 is B.
// latest 4: B, P, B, P
assert(predictNextOutcome(patternData as any, 3, 0) === 'B', 'F3: historical pattern followed by B');

// Fallback: Pair (last1 === last2)
const pairData = ['B', 'P', 'P'];
assert(predictNextOutcome(pairData as any, 3, 0) === 'P', 'F3 fallback: pair should follow last1 (P)');

// Fallback: Alternating 3 hands (B P B)
const chop3Data = ['B', 'P', 'B'];
assert(predictNextOutcome(chop3Data as any, 3, 0) === 'P', 'F3 fallback: alternating 3 should return last2 (P)');

// Fallback: tie count in historical 4-gram (1 B, 1 P) -> falls back to pair/chop3/last1
const tiePattern = ['B', 'P', 'B', 'P', 'B', 'B', 'P', 'B', 'P', 'P', 'B', 'P', 'B', 'P'];
// 4-gram B P B P appeared at 0..3 (-> B at 4) and 6..9 (-> P at 10) => tie 1 vs 1!
// Fallback sees last1='P', last2='B', last3='P' => chop3 -> returns last2 ('B')
assert(predictNextOutcome(tiePattern as any, 3, 0) === 'B', 'F3 tie pattern falls back cleanly');
console.log('✔ Formula 3 logic passed');

console.log('\n=== TEST 5B: Replay Simulation, maxTobSteps=3 Loss & Hot Room ===');
// Force Formula 2 (Anti-Trend) on all-B shoe of 10 hands:
// i=6: tob=0 -> pred P, actual B -> miss (graph 0, tob->1)
// i=7: tob=1 -> pred P, actual B -> miss (graph 0, tob->2)
// i=8: tob=2 -> pred P, actual B -> miss (graph 0, tob->3)
// i=9: tob=3 (>=3 escape!) -> pred B, actual B -> HIT! (graph 1, status {win, tob:3}, tob->0)
const allB10 = Array(10).fill('B') as Array<'B' | 'P'>;
const f2AllB10 = evaluateFormula(allB10, 2);
assert(JSON.stringify(f2AllB10.historyGraph) === JSON.stringify([0, 0, 0, 1]), 'F2 10xB graph');
assert(f2AllB10.historyStatus.length === 1 && f2AllB10.historyStatus[0].status === 'win' && f2AllB10.historyStatus[0].tob === 3, 'F2 10xB win on tob 3');
assert(f2AllB10.tobCurrent === 0 && f2AllB10.percenWin === 100, 'F2 10xB reset tob and 100%');

// Force Formula 1 on all-B shoe of 10 hands (bRatio = 1 > 0.60 so ALWAYS predicts P):
// i=6 (tob=0->1), i=7 (tob=1->2), i=8 (tob=2->3), i=9 (tob=3 >= maxTobSteps -> loss '-', tob->0)
const f1AllB10 = evaluateFormula(allB10, 1);
assert(JSON.stringify(f1AllB10.historyGraph) === JSON.stringify([0, 0, 0, 0]), 'F1 10xB graph all 0');
assert(f1AllB10.historyStatus.length === 1 && f1AllB10.historyStatus[0].status === 'loss' && f1AllB10.historyStatus[0].tob === '-', 'F1 10xB loss at maxTobSteps=3');
assert(f1AllB10.tobCurrent === 0 && f1AllB10.percenWin === 0, 'F1 10xB 0% win');

// Hot room test: Formula 2 on alternating P,B,P,B,P,B,P,B,P,B (10 hands)
const alt10 = ['P', 'B', 'P', 'B', 'P', 'B', 'P', 'B', 'P', 'B'] as Array<'B' | 'P'>;
const f2Alt10 = evaluateFormula(alt10, 2);
assert(JSON.stringify(f2Alt10.historyGraph) === JSON.stringify([1, 1, 1, 1]), 'F2 alt10 all wins');
assert(f2Alt10.isHotRoom === true, 'F2 alt10 should be hot room');
console.log('✔ Replay, maxTobSteps=3, and isHotRoom passed');

console.log('\n=== TEST 6: Real Data from 8 Rooms (siriapi_all_formulas_and_results.json) ===');
const realDataFile = path.resolve(process.cwd(), 'public/siriapi_all_formulas_and_results.json');
assert(fs.existsSync(realDataFile), 'Real 8-room fixture file must exist');
const json = JSON.parse(fs.readFileSync(realDataFile, 'utf8'));
for (let r = 1; r <= 8; r++) {
  const roomKey = `room_${r}`;
  const roomInfo = json.data[roomKey];
  assert(Boolean(roomInfo), `Missing ${roomKey}`);
  const beadRoad = roomInfo.beadRoad || [];
  // Test chronological sorting even if shuffled
  const shuffled = [...beadRoad].reverse();
  const outcomes = extractChronologicalOutcomesFromBeadRoad(shuffled);
  const bpHistory = sanitizeBpHistory(outcomes);

  const allFormulas = evaluateAllFormulas(outcomes);
  console.log(`\nRoom #${r} (Total cards: ${outcomes.length}, Valid B/P: ${bpHistory.length}):`);
  for (const f of FORMULA_IDS) {
    const res = allFormulas[f];
    assert(res.metadata.id === f && FORMULA_METADATA[f].id === f, 'Metadata matches formula ID');
    if (bpHistory.length < 6) {
      assert(res.nextStep === null && res.percenWin === 0 && res.historyGraph.length === 0, `Room #${r} F${f} < 6 hands invariants`);
    } else {
      assert(res.nextStep === '0' || res.nextStep === '2', `Room #${r} F${f} must predict 0 or 2`);
      assert(res.historyGraph.length === bpHistory.length - 6, `Room #${r} F${f} graphLen === bpLen - 6`);
      assert(res.percenWin !== null && res.percenWin >= 0 && res.percenWin <= 100, `Room #${r} F${f} valid win%`);
      assert(res.tobCurrent >= 0 && res.tobCurrent <= 3, `Room #${r} F${f} tobCurrent in [0..3]`);
    }
    console.log(
      `  Formula ${f}: Next=${res.nextStepLabel} (${res.nextStep}) | Win%=${res.percenWin}% | CurrentTob=${res.tobCurrent} | Hot=${res.isHotRoom} | GraphLen=${res.historyGraph.length} | StatusItems=${res.historyStatus.length}`
    );
  }
}
console.log('\n✔ All tests passed successfully!');
