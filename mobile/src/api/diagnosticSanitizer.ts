const SENSITIVE_TELEMETRY_KEY =
  /(?:api[_-]?key|admin[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|api[_-]?token|authorization|password|credential|secret|rpc[_-]?url|ws[_-]?url|websocket[_-]?url|bearer|(?:^|[_-])token(?:$|[_-]))/i;

type RedactionRule = readonly [pattern: RegExp, replacement: string];

// Keep the rule data outside sanitizeDiagnosticText so the public sanitizer
// remains a small, auditable sequence rather than a high-complexity method.
const DIAGNOSTIC_REDACTION_RULES: readonly RedactionRule[] = [
  // Strip URL basic-auth credentials before inspecting the host/path.
  [
    /((?:https?|wss?):\/\/)[^\s/@:]+:[^\s/@]+@/gi,
    "$1[redacted]@",
  ],
  // Alchemy and Infura use versioned path credentials (for example /v2/<key>, /v3/<project-id>).
  [
    /((?:https?|wss?):\/\/[^/?#\s]*\.(?:alchemy\.com|infura\.io)(?::\d+)?\/v\d+\/)[^/?#\s]+/gi,
    "$1[redacted]",
  ],
  // QuickNode-style endpoints put the credential in the first path segment.
  [
    /((?:https?|wss?):\/\/[^/?#\s]*\.(?:quiknode\.pro|quicknode\.com|quiknode\.com|quicknode\.pro)(?::\d+)?\/)[^/?#\s]+/gi,
    "$1[redacted]",
  ],
  // Also cover explicit credential-labelled path segments on other RPC providers.
  [
    /((?:https?|wss?):\/\/[^/?#\s]+\/(?:rpc|token|apikey|api-key|key|project(?:id)?|auth)\/)[^/?#\s]+/gi,
    "$1[redacted]",
  ],
  // Opaque high-entropy path components are treated as credentials in diagnostics.
  [
    /((?:https?|wss?):\/\/[^/?#\s]+\/(?:[^/?#\s]+\/)*)[A-Za-z0-9_-]{32,}(?=[/?#\s.,;:)\]]|$)/gi,
    "$1[redacted]",
  ],
  // Query credentials are redacted for both HTTP and WebSocket URLs.
  [
    /([?&](?:api[_-]?key|apikey|x-api-key|access[_-]?token|refresh[_-]?token|api[_-]?token|token|secret|password|authorization|auth|project[_-]?id|key)=)[^&#\s]*/gi,
    "$1[redacted]",
  ],
];

export function sanitizeDiagnosticText(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;

  let sanitized = value;
  for (const [pattern, replacement] of DIAGNOSTIC_REDACTION_RULES) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  return sanitized;
}

export function sanitizeTelemetryValue(value: unknown, key = ""): unknown {
  if (SENSITIVE_TELEMETRY_KEY.test(key)) return undefined;
  if (Array.isArray(value)) return value.map((item) => sanitizeTelemetryValue(item));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([childKey]) => !SENSITIVE_TELEMETRY_KEY.test(childKey))
        .map(([childKey, childValue]) => [childKey, sanitizeTelemetryValue(childValue, childKey)]),
    );
  }
  if (typeof value === "string") return sanitizeDiagnosticText(value) ?? "";
  return value;
}

export function sanitizeTelemetryRecord(
  value: Record<string, unknown>,
): Readonly<Record<string, unknown>> {
  return sanitizeTelemetryValue(value) as Readonly<Record<string, unknown>>;
}
