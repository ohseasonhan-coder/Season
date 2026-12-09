// Auto-split facade: grouped exports from the stable legacy core.
export {
  calcCFOScoreFromMetrics
} from "../seasonCore.jsx";
export {
  normalizeReturnRate,
  buildCFOScoreSimulation,
  modelSafeScore,
  buildCFODecisionModel,
  getEmergencyFundFromCFOData,
  getYearlyIsaContributionFromCFOData,
  buildNextCFOFlowAction,
  buildCFOActionPreview,
  detectCFOActionKind,
  defaultCFOActionForm,
  getCFOActionRuleKey,
  getCFOExecutionKey,
  getCFOExecutionDuplicateInfo,
  getAccountAssetCurrent,
  getPortfolioMarketValue,
  buildCFOExecutionVerification,
  findAssetIndexByAccountName,
  ensureAssetRow,
  addToAssetCurrent,
  buildCFOInvestmentAllocation,
  applyPortfolioBuy,
  applyCFOActionToData,
  undoPortfolioBuy,
  rollbackCFOActionFromData
} from "../tabs/DashboardTab.jsx";
