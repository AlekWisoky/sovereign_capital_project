import React, { useEffect } from 'react';
import { setWalletConnectSession } from '../walletConnect/session';

/**
 * Native WalletConnect is intentionally unavailable until an approved SDK
 * replaces the archived modal dependency.
 *
 * Keep this mount dependency-free so the application bundle remains resolvable
 * while the capability is deferred. The session API therefore stays fail-closed:
 * no provider, no address, no open action, and no wallet authority.
 */
export function WalletConnectMount() {
  useEffect(() => {
    setWalletConnectSession({
      provider: null,
      address: '',
      isConnected: false,
      open: null,
    });

    return () => {
      setWalletConnectSession({
        provider: null,
        address: '',
        isConnected: false,
        open: null,
      });
    };
  }, []);

  return null;
}
