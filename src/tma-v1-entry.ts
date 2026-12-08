import { TelePortCrypto } from './crypto/teleport-crypto';

declare global {
  interface Window {
    TelePortCrypto: typeof TelePortCrypto;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortCrypto = TelePortCrypto;
}

export * from './crypto/teleport-crypto';
export { TelePortCrypto };
