// Auto-split facade: grouped exports from the stable legacy core.
export {
  safeParseJSON,
  isValidAppData,
  cleanupOldBackups,
  createStorageBackup,
  restoreLatestValidBackup,
  loadData,
  saveData
} from "../seasonCore.jsx";
export {
  estimateJSONSizeBytes,
  formatBytes,
  getStorageBackupList,
  createManualStorageBackup,
  restoreStorageBackup,
  deleteStorageBackup,
  validateImportedAppData
} from "../tabs/DataTab.jsx";
