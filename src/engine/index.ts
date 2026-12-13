/**
 * Public engine API. Pure functions: state in, new state out.
 * Functions that need content take it as the second argument
 * (see docs/decisions.md).
 */
export type * from './state.ts';
export { ok, fail } from './state.ts';
export { newGame, endWeek, resolveDraws, finishAssessment } from './week.ts';
export {
  applyChange,
  queueChange,
  cancelChange,
  approvalProcess,
  pendingValue,
  formatValue,
  fieldDef,
  pendingHours,
  creatable,
  defaultFields,
} from './changes.ts';
export {
  setProcessCadence,
  setProcessWeek,
  runProcessOnce,
  cancelRunOnce,
  MONTH_WEEKS,
  automateProcess,
  processAvailable,
  runHours,
  averageToil,
  ranThisPeriod,
  periodIndex,
} from './processes.ts';
export { respondToEvent, ACKNOWLEDGE } from './events.ts';
export {
  startAudit,
  testIncluded,
  answerAuditRequest,
  finishAudit,
  currentRequest,
  requestText,
  auditOpinion,
  assessmentWords,
  scenarioAssessmentWords,
  currentAssessmentWords,
  isReviewSession,
  isIso,
  isExcluded,
  scenarioIsoAudit,
  setApplicability,
  soaFlag,
  soaOpen,
  controlName,
  describeChange,
  auditNote,
  auditFindings,
  annexRefs,
  gradeOf,
} from './audit.ts';
export type { AnnexRef, AuditNote, AuditFinding, AssessmentWords } from './audit.ts';
export { hintPolicy, castName, offerHints } from './hints.ts';
export { runExercise, exerciseStatuses, nextAssessment, oddsBand } from './exercises.ts';
export type { ExerciseStatus } from './exercises.ts';
export { unlockConcepts, unreadConcepts, markConceptsRead, CONCEPTS_PER_WEEK } from './concepts.ts';
export { cloudBill, resourceCost, burn, monthlyRevenue, fieldCost } from './costs.ts';
export { evaluate, resolvePath, instancesOf } from './predicates.ts';
export { hoursLeft, money, hours, pct } from './util.ts';
export * from './difficulty.ts';
export * from './clients.ts';
