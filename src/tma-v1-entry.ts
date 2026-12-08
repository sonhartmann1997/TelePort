import { TelePortCrypto } from './crypto/teleport-crypto';
import {
  TelePortClientKeyring,
  TelePortKeyring,
  decryptRecoveryBundleWithPassphrase,
  encryptRecoveryBundleWithPassphrase,
  isBotApi90DeviceStorageAvailable,
  isBotApi90SecureStorageAvailable,
  translateDeviceErrorToGerman,
} from './crypto/teleport-keyring';
import {
  TelePortCatalog,
  TelePortCatalogSyncEngine,
  buildMediaId,
  detectClientFeatures,
  enforceNoReferrerOnTmdbImages,
  executeWithExponentialBackoff,
  extractQualityBadgesFromCatalogMeta,
  normalizeGermanTranslit,
  normalizeSearchText,
  parseRetryAfterMs,
  selectPreferredStreamSource,
} from './catalog/teleport-catalog-sync';

declare global {
  interface Window {
    TelePortCrypto: typeof TelePortCrypto;
    TelePortKeyring: TelePortClientKeyring;
    TelePortCatalog: TelePortCatalogSyncEngine;
    __restoreLastFocus?: () => boolean;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortCrypto = TelePortCrypto;
  window.TelePortKeyring = TelePortKeyring;
  window.TelePortCatalog = TelePortCatalog;
  if (typeof window.__restoreLastFocus !== 'function') {
    window.__restoreLastFocus = () => TelePortCatalog.restoreLastFocus();
  }
}

export * from './crypto/teleport-crypto';
export * from './crypto/teleport-keyring';
export * from './catalog/teleport-catalog-sync';
export {
  TelePortCrypto,
  TelePortKeyring,
  TelePortClientKeyring,
  TelePortCatalog,
  TelePortCatalogSyncEngine,
  buildMediaId,
  decryptRecoveryBundleWithPassphrase,
  detectClientFeatures,
  encryptRecoveryBundleWithPassphrase,
  enforceNoReferrerOnTmdbImages,
  executeWithExponentialBackoff,
  extractQualityBadgesFromCatalogMeta,
  isBotApi90DeviceStorageAvailable,
  isBotApi90SecureStorageAvailable,
  normalizeGermanTranslit,
  normalizeSearchText,
  parseRetryAfterMs,
  selectPreferredStreamSource,
  translateDeviceErrorToGerman,
};
