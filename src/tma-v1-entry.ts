import { TelePortCrypto } from './crypto/teleport-crypto';
import {
  TelePortClientKeyring,
  TelePortKeyring,
  decryptRecoveryBundleWithPassphrase,
  detectClientPlatform,
  encryptRecoveryBundleWithPassphrase,
  isBotApi90DeviceStorageAvailable,
  isBotApi90SecureStorageAvailable,
  isGenericLegacyDeviceName,
  translateDeviceErrorToGerman,
} from './crypto/teleport-keyring';
import {
  TelePortCatalog,
  TelePortCatalogSyncEngine,
  buildMediaId,
  detectClientFeatures,
  enforceNoReferrerOnTmdbImages,
  ensureSecureContextBootGuard,
  executeWithExponentialBackoff,
  extractQualityBadgesFromCatalogMeta,
  normalizeGermanTranslit,
  normalizeSearchText,
  parseRetryAfterMs,
  pickMediaBackdropUrl,
  pickMediaPosterUrl,
  resolveTmdbImageUrl,
  selectPreferredStreamSource,
} from './catalog/teleport-catalog-sync';

import {
  suggestSearchTypoCorrection,
  weightedKeyboardEditDistance,
} from './catalog/sync/search-typo-engine';

declare global {
  interface Window {
    TelePortCrypto: typeof TelePortCrypto;
    TelePortKeyring: TelePortClientKeyring;
    TelePortCatalog: TelePortCatalogSyncEngine;
    resolveTmdbImageUrl?: typeof resolveTmdbImageUrl;
    suggestSearchTypoCorrectionClient?: typeof suggestSearchTypoCorrection;
    __restoreLastFocus?: () => boolean;
    __tpEnsureSecureContextBootGuard?: () => boolean;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortCrypto = TelePortCrypto;
  window.TelePortKeyring = TelePortKeyring;
  window.TelePortCatalog = TelePortCatalog;
  window.__tpEnsureSecureContextBootGuard = ensureSecureContextBootGuard;
  ensureSecureContextBootGuard();
  if (typeof window.resolveTmdbImageUrl !== 'function') {
    window.resolveTmdbImageUrl = resolveTmdbImageUrl;
  }
  if (typeof window.suggestSearchTypoCorrectionClient !== 'function') {
    window.suggestSearchTypoCorrectionClient = suggestSearchTypoCorrection;
  }
  if (typeof window.__restoreLastFocus !== 'function') {
    window.__restoreLastFocus = () => TelePortCatalog.restoreLastFocus();
  }
}

export * from './crypto/teleport-crypto';
export * from './crypto/teleport-keyring';
export * from './catalog/teleport-catalog-sync';
export * from './catalog/sync/search-typo-engine';
export {
  TelePortCrypto,
  TelePortKeyring,
  TelePortClientKeyring,
  TelePortCatalog,
  TelePortCatalogSyncEngine,
  buildMediaId,
  decryptRecoveryBundleWithPassphrase,
  detectClientFeatures,
  detectClientPlatform,
  encryptRecoveryBundleWithPassphrase,
  enforceNoReferrerOnTmdbImages,
  ensureSecureContextBootGuard,
  executeWithExponentialBackoff,
  extractQualityBadgesFromCatalogMeta,
  isBotApi90DeviceStorageAvailable,
  isBotApi90SecureStorageAvailable,
  isGenericLegacyDeviceName,
  normalizeGermanTranslit,
  normalizeSearchText,
  parseRetryAfterMs,
  pickMediaBackdropUrl,
  pickMediaPosterUrl,
  resolveTmdbImageUrl,
  selectPreferredStreamSource,
  suggestSearchTypoCorrection,
  translateDeviceErrorToGerman,
  weightedKeyboardEditDistance,
};
