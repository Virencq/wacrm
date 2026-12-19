// ============================================================
// API key scopes — pure, unit-testable, no I/O.
// ============================================================

export const API_SCOPES = [
  'messages:send',
  'messages:read',
  'contacts:read',
  'contacts:write',
  'conversations:read',
  'broadcasts:send',
  'webhooks:manage',
  'calls:read',
  'calls:write',
  'deals:write',
  'deals:read',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

// Sales event write and customer context read. No messaging or webhook access.
export const AGENTOS_SALES_SCOPES = [
  'contacts:read', 'contacts:write', 'calls:read', 'calls:write', 'deals:read', 'deals:write',
] as const satisfies readonly ApiScope[];

export const SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  'messages:send': 'Send WhatsApp messages',
  'messages:read': 'Read messages and their delivery status',
  'contacts:read': 'List and read contacts',
  'contacts:write': 'Create and update contacts',
  'conversations:read': 'List and read conversations',
  'broadcasts:send': 'Launch broadcast campaigns',
  'webhooks:manage': 'Register and manage outbound event webhooks',
  'calls:read': 'Read AI and GSM call records',
  'deals:read': 'Read CRM opportunities and customer follow-up context',
  'deals:write': 'Create and advance sales deals from calls',
  'calls:write': 'Create call records and outcomes from voice agents',
};

export function isApiScope(value: unknown): value is ApiScope {
  return (
    typeof value === 'string' &&
    (API_SCOPES as readonly string[]).includes(value)
  );
}

export function normalizeScopes(input: unknown): ApiScope[] | null {
  if (!Array.isArray(input)) return null;
  const out: ApiScope[] = [];
  for (const entry of input) {
    if (!isApiScope(entry)) return null;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

export function hasScope(
  granted: readonly string[],
  required: ApiScope
): boolean {
  return granted.includes(required);
}
