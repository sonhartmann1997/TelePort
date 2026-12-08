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

declare global {
  interface Window {
    TelePortCrypto: typeof TelePortCrypto;
    TelePortKeyring: TelePortClientKeyring;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortCrypto = TelePortCrypto;
  window.TelePortKeyring = TelePortKeyring;
}

export * from './crypto/teleport-crypto';
export * from './crypto/teleport-keyring';
export {
  TelePortCrypto,
  TelePortKeyring,
  TelePortClientKeyring,
  decryptRecoveryBundleWithPassphrase,
  encryptRecoveryBundleWithPassphrase,
  isBotApi90DeviceStorageAvailable,
  isBotApi90SecureStorageAvailable,
  translateDeviceErrorToGerman,
};
