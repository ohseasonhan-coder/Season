// Auto-split facade: grouped exports from the stable legacy core.
export {
  buildServerSymbolFromRow,
  normalizeCurrency,
  getFxUsdKrw,
  getFxRate,
  priceToKRW,
  investedToKRW,
  loadMarketCache,
  saveMarketCache,
  isFreshMarketAsOf,
  cacheQuoteKey,
  getCachedQuote,
  rememberQuote
} from "../seasonCore.jsx";
export {
  normalizeStockQuery
} from "../tabs/PortfolioTab.jsx";
