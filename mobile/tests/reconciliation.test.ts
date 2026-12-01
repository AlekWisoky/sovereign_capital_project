import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Reconciler,
  classifyReconciliationFreshness,
} from '../src/api/reconciliation';
import {
  externalWalletTransactionFromPrepared,
  reconcileSubmittedExternalWalletTransaction,
  submitPreparedExternalWalletTransaction,
  validatePreparedExternalWalletTransaction,
} from '../src/api/offRampExternalWallet';
import { connectWalletConnect, setWalletConnectSession, subscribeWalletConnect, walletConnectState } from '../src/walletConnect/session';

type TestState = { value: number };

const makeReconciler = () => new Reconciler<TestState>();

test('reconciliation starts unavailable without a successful authoritative observation', () => {
  assert.equal(classifyReconciliationFreshness(10_000, {}), 'unavailable');
});

test('reconciliation freshness degrades before becoming stale', () => {
  assert.equal(classifyReconciliationFreshness(10_000, { lastAuthoritativeAtMs: 9_000 }), 'fresh');
  assert.equal(classifyReconciliationFreshness(20_000, { lastAuthoritativeAtMs: 10_000 }), 'degraded');
  assert.equal(classifyReconciliationFreshness(31_000, { lastAuthoritativeAtMs: 10_000 }), 'stale');
});

test('authoritative polling establishes canonical truth after an advisory realtime observation', () => {
  const reconciler = makeReconciler();
  assert.equal(reconciler.acceptRealtime({ value: 1 }, 100, 1_000), true);
  assert.equal(reconciler.acceptAuthoritative({ value: 2 }, 200, 2_000), true);

  const state = reconciler.snapshot(2_000);
  assert.deepEqual(state.value, { value: 2 });
  assert.deepEqual(state.advisoryValue, { value: 1 });
  assert.equal(state.meta.lastSource, 'authoritative');
  assert.equal(state.meta.authoritativeVersion, 1);
  assert.equal(state.meta.realtimeVersion, 1);
});

test('newer realtime observations never overwrite newer authoritative truth', () => {
  const reconciler = makeReconciler();
  assert.equal(reconciler.acceptAuthoritative({ value: 10 }, 500, 1_000), true);
  assert.equal(reconciler.acceptRealtime({ value: 11 }, 600, 1_100), true);

  const state = reconciler.snapshot(1_100);
  assert.deepEqual(state.value, { value: 10 });
  assert.deepEqual(state.advisoryValue, { value: 11 });
  assert.equal(state.meta.authoritativeVersion, 1);
  assert.equal(state.meta.realtimeVersion, 1);
});

test('older realtime observations cannot overwrite newer realtime observations', () => {
  const reconciler = makeReconciler();
  assert.equal(reconciler.acceptRealtime({ value: 2 }, 200, 2_000), true);
  assert.equal(reconciler.acceptRealtime({ value: 1 }, 100, 3_000), false);
  assert.deepEqual(reconciler.snapshot(3_000).advisoryValue, { value: 2 });
});

test('realtime does not make canonical truth fresh when authoritative polling is stale', () => {
  const reconciler = makeReconciler();
  assert.equal(reconciler.acceptAuthoritative({ value: 1 }, 100, 1_000), true);
  assert.equal(reconciler.acceptRealtime({ value: 2 }, 200, 15_000), true);
  assert.equal(reconciler.snapshot(15_000).freshness, 'degraded');
  assert.equal(reconciler.snapshot(22_001).freshness, 'stale');
});

test('errors do not erase the last known good canonical value', () => {
  const reconciler = makeReconciler();
  reconciler.acceptAuthoritative({ value: 7 }, 100, 1_000);
  reconciler.recordError(new Error('backend unavailable'), 2_000);

  const state = reconciler.snapshot(2_000);
  assert.deepEqual(state.value, { value: 7 });
  assert.equal(state.meta.lastError, 'backend unavailable');
  assert.equal(state.freshness, 'fresh');
});

test('external-wallet prepared transaction binds the connected wallet when backend prepare is sender-agnostic', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const provider = { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0x1' : null };
  setWalletConnectSession({ provider, address, isConnected: true });

  const tx = externalWalletTransactionFromPrepared({
    ok: true,
    from_address: null,
    requested_from_address: null,
    tx: {
      to: '0x2222222222222222222222222222222222222222',
      data: '0x1234',
      value: '0x0',
      chainId: 1,
    },
  });

  assert.deepEqual(tx, {
    from: address,
    to: '0x2222222222222222222222222222222222222222',
    data: '0x1234',
    value: '0x0',
    chainId: '0x1',
  });
  setWalletConnectSession({ provider: null, address: null, isConnected: false });
});

test('external-wallet validation rejects a prepared sender different from the connected wallet', async () => {
  const connected = '0x1111111111111111111111111111111111111111';
  const prepared = '0x3333333333333333333333333333333333333333';
  const provider = { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0x1' : null };
  setWalletConnectSession({ provider, address: connected, isConnected: true });

  const result = await validatePreparedExternalWalletTransaction({
    ok: true,
    from_address: prepared,
    tx: {
      to: '0x2222222222222222222222222222222222222222',
      data: '0x1234',
      value: '0x0',
      chainId: 1,
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.reasonCode, 'wallet_sender_mismatch');
  setWalletConnectSession({ provider: null, address: null, isConnected: false });
});

test('external-wallet validation rejects a connected wallet on the wrong chain', async () => {
  const address = '0x1111111111111111111111111111111111111111';
  const provider = { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0x2' : null };
  setWalletConnectSession({ provider, address, isConnected: true });

  const result = await validatePreparedExternalWalletTransaction({
    ok: true,
    from_address: address,
    tx: {
      to: '0x2222222222222222222222222222222222222222',
      data: '0x1234',
      value: '0x0',
      chainId: 1,
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.reasonCode, 'wallet_chain_mismatch');
  setWalletConnectSession({ provider: null, address: null, isConnected: false });
});

test('external-wallet submission fails closed when no wallet is connected', async () => {
  setWalletConnectSession({ provider: null, address: null, isConnected: false });

  await assert.rejects(
    submitPreparedExternalWalletTransaction({
      ok: true,
      from_address: '0x1111111111111111111111111111111111111111',
      tx: {
        to: '0x2222222222222222222222222222222222222222',
        data: '0x1234',
        value: '0x0',
        chainId: 1,
      },
    }),
    /external_wallet_wallet_not_connected/,
  );
});

test('external-wallet submission rejects an invalid transaction hash from the wallet', async () => {
  const address = '0x1111111111111111111111111111111111111111';
  const provider = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return '0x1';
      if (method === 'eth_sendTransaction') return '0xdeadbeef';
      return null;
    },
  };
  setWalletConnectSession({ provider, address, isConnected: true });

  await assert.rejects(
    submitPreparedExternalWalletTransaction({
      ok: true,
      from_address: address,
      tx: {
        to: '0x2222222222222222222222222222222222222222',
        data: '0x1234',
        value: '0x0',
        chainId: 1,
      },
    }),
    /Wallet returned an invalid transaction hash/,
  );
  setWalletConnectSession({ provider: null, address: null, isConnected: false });
});

test('external-wallet submission returns the bound transaction and submitted status', async () => {
  const address = '0x1111111111111111111111111111111111111111';
  const transactionHash = `0x${'a'.repeat(64)}`;
  let sent: Record<string, unknown> | undefined;
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === 'eth_chainId') return '0x1';
      if (method === 'eth_sendTransaction') {
        sent = params?.[0] as Record<string, unknown>;
        return transactionHash;
      }
      return null;
    },
  };
  setWalletConnectSession({ provider, address, isConnected: true });

  const prepared = {
    ok: true,
    from_address: address,
    tx: {
      to: '0x2222222222222222222222222222222222222222',
      data: '0x1234',
      value: '0x0',
      chainId: 1,
    },
  };
  const result = await submitPreparedExternalWalletTransaction(prepared);

  assert.equal(result.txHash, transactionHash);
  assert.equal(result.status, 'submitted');
  assert.equal(result.intentId.length, 64);
  assert.deepEqual(result.transaction, {
    from: address,
    to: '0x2222222222222222222222222222222222222222',
    data: '0x1234',
    value: '0x0',
    chainId: '0x1',
  });
  assert.deepEqual(sent, {
    from: address,
    to: '0x2222222222222222222222222222222222222222',
    data: '0x1234',
    value: '0x0',
    chainId: '0x1',
  });
  setWalletConnectSession({ provider: null, address: null, isConnected: false });
});

test('external-wallet reconciliation uses the bound transaction after wallet disconnect', async () => {
  const transaction = { from: '0x1111111111111111111111111111111111111111', to: '0x2222222222222222222222222222222222222222', data: '0x1234', value: '0x0', chainId: '0x1' };
  let body: Record<string, unknown> | undefined;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ ok: true, settled: false }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    setWalletConnectSession({ provider: null, address: null, isConnected: false });
    const result = await reconcileSubmittedExternalWalletTransaction('https://example.test', 'admin-key', transaction, `0x${'a'.repeat(64)}`);
    assert.deepEqual(result, { ok: true, settled: false });
    assert.equal(body?.from_address, transaction.from);
    assert.equal(body?.to, transaction.to);
    assert.equal(body?.data, transaction.data);
    assert.equal(body?.value, transaction.value);
    assert.equal(body?.chain_id, transaction.chainId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WalletConnect entry point exposes modal availability and publishes connection changes', async () => {
  let opened = 0;
  let notifications = 0;
  const unsubscribe = subscribeWalletConnect(() => { notifications += 1; });
  const address = '0x1111111111111111111111111111111111111111';
  const provider = { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0x1' : null };

  setWalletConnectSession({ provider: null, address: null, isConnected: false, open: async () => { opened += 1; } });
  assert.equal(walletConnectState().available, true);
  assert.equal(walletConnectState().connected, false);

  await connectWalletConnect();
  assert.equal(opened, 1);

  setWalletConnectSession({ provider, address, isConnected: true, open: async () => { opened += 1; } });
  assert.equal(walletConnectState().available, true);
  assert.equal(walletConnectState().connected, true);
  assert.equal(walletConnectState().address, address);
  assert.ok(notifications >= 2);

  setWalletConnectSession({ provider: null, address: null, isConnected: false, open: null });
  assert.equal(walletConnectState().available, false);
  assert.equal(walletConnectState().connected, false);
  unsubscribe();
});

test('WalletConnect connect action fails closed when the native modal is not mounted', async () => {
  setWalletConnectSession({ provider: null, address: null, isConnected: false, open: null });
  assert.equal(walletConnectState().available, false);
  await assert.rejects(connectWalletConnect(), /WalletConnect is unavailable/);
});
