// Auto-split facade: grouped exports from the stable legacy core.
export {
  loadUserSmsCategoryRules,
  loadUserSmsPatternRules,
  normalizeSmsLine,
  detectSmsInstitution,
  parseSmsDate,
  extractSmsAmount,
  detectSmsType,
  extractSmsContent,
  findMatchedAccount,
  applyUserSmsPatternRules,
  parseSmsText,
  guessCategory,
  guessSubcategory
} from "../seasonCore.jsx";
export {
  parseCsvText
} from "../tabs/TransactionsTab.jsx";
