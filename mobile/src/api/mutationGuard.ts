export type MutationKind =
  | 'runtime_control'
  | 'settings'
  | 'enable_live_trading'
  | 'disable_live_trading'
  | 'execution'
  | 'withdrawal'
  | 'launch_control'
  | 'chain_control';

export type MutationGuardContext = {
  role: 'operator' | 'read_only';
  locked: boolean;
  adminKeyPresent: boolean;
  backendReachable: boolean;
  backendLiveAuthority: boolean;
  explicitConfirmation: boolean;
};

export type MutationGuardResult =
  | { allowed: true }
  | { allowed: false; reasonCode: string };

const LIVE_AUTHORITY_MUTATIONS = new Set<MutationKind>([
  'enable_live_trading',
  'execution',
  'withdrawal',
]);

/**
 * Client-side safety boundary for operator mutations.
 *
 * This is intentionally fail-closed. It is a UX/security boundary, not a
 * replacement for backend authorization or canonical governance.
 */
export function guardMutation(
  kind: MutationKind,
  context: MutationGuardContext,
): MutationGuardResult {
  if (context.role !== 'operator') return { allowed: false, reasonCode: 'operator_required' };
  if (context.locked) return { allowed: false, reasonCode: 'operator_locked' };
  if (!context.adminKeyPresent) return { allowed: false, reasonCode: 'admin_key_required' };
  if (!context.backendReachable) return { allowed: false, reasonCode: 'backend_unavailable' };

  if (LIVE_AUTHORITY_MUTATIONS.has(kind) && !context.backendLiveAuthority) {
    return { allowed: false, reasonCode: 'live_authority_disabled' };
  }

  if (!context.explicitConfirmation) {
    return { allowed: false, reasonCode: 'explicit_confirmation_required' };
  }

  return { allowed: true };
}

export function mutationKindForSettingsPatch(
  patch: Record<string, unknown>,
): MutationKind {
  const controlMode = String(patch.controlMode ?? patch.control_mode ?? '')
    .trim()
    .toLowerCase();

  // CommandCenterService maps both assist/auto and paused:false to
  // runtime.set_settings(auto_trading=True). Treat these aliases as live
  // activation, not ordinary settings, until Issue #89 grants authority.
  if (
    patch.auto_trading === true
    || patch.dry_run === false
    || patch.paused === false
    || controlMode === 'assist'
    || controlMode === 'auto'
  ) {
    return 'enable_live_trading';
  }

  if (
    patch.auto_trading === false
    || patch.paused === true
    || controlMode === 'view_only'
  ) {
    return 'disable_live_trading';
  }

  return 'settings';
}
