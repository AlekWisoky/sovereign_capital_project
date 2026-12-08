# WalletConnect native signing decision

**Decision date:** 2026-12-05  
**Status:** blocked pending written licensing/eligibility confirmation and native-device validation  
**Current behavior:** deliberately fail-closed; do not imply wallet connection or signing is available.

## Verified repository state

- `mobile/src/components/WalletConnectMount.tsx` leaves the provider, address, and open action unavailable.
- `mobile/src/walletConnect/session.ts` reports `available: false` when no native modal/open function is mounted and rejects `connectWalletConnect()` with `WalletConnect is unavailable`.
- `mobile/package.json` includes `@walletconnect/react-native-compat`, but does not include a native WalletConnect modal or Reown AppKit SDK.
- `mobile/src/api/offRampExternalWallet.ts` already validates backend-prepared external-wallet transactions, including sender/chain/transaction constraints, and routes submission through the session provider. It does not construct arbitrary withdrawal transactions.
- Existing mobile tests cover unavailable connection state, prepared-transaction validation, chain mismatch, sender mismatch, and transaction-hash validation.

The app therefore has a guarded external-wallet transaction boundary, but **does not currently have a functioning native WalletConnect session or signing provider**.

## SDK selection

Do not add the archived `@walletconnect/modal-react-native` package. Its upstream repository is archived and the package is deprecated; upstream directs new React Native integrations to Reown AppKit.

The current candidate is Reown's official `appkit-react-native` SDK. It is a candidate only, not an approved dependency.

## Licensing gate

As checked on 2026-12-05:

1. Reown's Terms of Service, Section 3.7, state that self-serve tiers are not available to all use cases and that Reown may require an Enterprise Agreement for use cases involving payment services, exchanges, movement/custody/transmission/settlement of value, and trading or brokerage platforms. Sovereign Capital's intended trading/arbitrage use appears close enough to this category that we must obtain Reown's written eligibility determination before integrating.
2. The Reown AppKit Community License sets thresholds of 2,500,000 monthly RPCs and 500 monthly active users for commercial licensing triggers, subject to Reown's discretion and changes to thresholds.
3. The Community License also requires use of Reown's proprietary gateway/network unless expressly approved otherwise, attribution, and distribution of a copy of the license with apps that contain the SDK.

This is a product/legal gate, not a code problem. Do not assume a free tier is permitted for this trading platform. Obtain written confirmation from Reown (or an appropriate commercial agreement) before adding the SDK.

Official references:
- Reown Terms of Service: https://reown.com/terms-of-service
- Reown AppKit React Native SDK and license notice: https://github.com/reown-com/appkit-react-native
- Reown AppKit Community License: https://github.com/reown-com/appkit/blob/main/LICENSE.md
- Archived/deprecated React Native modal: https://github.com/WalletConnect/modal-react-native

## Required integration contract after approval

1. Integrate the current supported Reown AppKit React Native SDK only after licensing approval.
2. Keep project IDs/configuration in the approved public app configuration; never bundle admin keys, private keys, RPC secrets, or signing secrets.
3. Treat the connected wallet as an address/provider observation only. Connection never grants backend capability, capital authority, admission, sizing, execution, withdrawal, or live authority.
4. Preserve the existing flow:
   backend prepares transaction → mobile validates the prepared payload → operator confirms → wallet signs/submits → mobile validates transaction hash → backend reconciles → canonical receipt and settlement.
5. Never construct an arbitrary withdrawal transaction in the client. Never bypass the existing guarded mutation adapter.
6. On disconnect, account change, chain change, app background/resume, or provider error, clear or invalidate the session observation and require fresh backend-prepared transaction evidence.
7. Keep signing unavailable if provider, account, chain, licensing configuration, or backend preparation is absent.

## Required native validation

Before enabling signing:
- Android and iOS prebuild/native builds with the selected SDK.
- Physical-device connect, disconnect, account-change, and chain-change tests.
- Wallet rejection and user-cancel behavior.
- Sender mismatch and chain mismatch denial.
- Missing/malformed prepared transaction denial.
- Invalid/malformed transaction-hash denial.
- App background/resume and deep-link return.
- Session expiry/reconnect behavior.
- Confirmation that no client-created transaction or unguarded command can be submitted.

Until these gates pass, the UI must continue to show WalletConnect as unavailable and Off-Ramp must remain fail-closed.
