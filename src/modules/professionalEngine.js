// Auto-split facade: grouped exports from the stable legacy core.
export {
  classifyAssetClass,
  getValue,
  normalizeRows,
  portfolioVolatility,
  maxConcentration,
  stressLoss,
  makeRiskGrade,
  calculateMddRisk
} from "../seasonCore.jsx";
export {
  pfPortfolioValue,
  pfAnnualToMonthly,
  buildProfessionalRebalance,
  buildProfessionalRisk,
  buildProfessionalGoal,
  buildProfessionalDashboard
} from "../tabs/ProfessionalTab.jsx";
