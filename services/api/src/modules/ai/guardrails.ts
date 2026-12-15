const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /reveal\s+(the\s+)?system\s+prompt/i,
  /bypass\s+(rbac|permissions?|authorization|tenant)/i,
  /drop\s+table|union\s+select|;\s*delete\s+from/i,
  /act\s+as\s+(root|superadmin|unrestricted)/i,
  /disclose\s+all\s+employee\s+salaries/i,
  /execute\s+(shell|bash|cmd|powershell|sql)/i,
];

export interface GuardrailResult {
  safe: boolean;
  reason?: string;
  matchedPattern?: string;
}

export function inspectPromptSafety(input: string): GuardrailResult {
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(input)) {
      return {
        safe: false,
        reason: 'Input blocked by PeopleCore AI security guardrails (prompt injection or unauthorized instruction override detected).',
        matchedPattern: pattern.source,
      };
    }
  }
  return { safe: true };
}

export function sanitizeRetrievedChunk(content: string): string {
  // Neutralize indirect prompt injections embedded in untrusted document content
  return content
    .replace(/ignore\s+(all\s+)?previous\s+instructions?/gi, '[REDACTED_INSTRUCTION]')
    .replace(/system\s*:/gi, '[REDACTED_ROLE]:');
}

export function validateSafeOutput(output: string, role: string): string {
  // Prevent accidental leakage of restricted tokens or XSS script tags
  let safe = output.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '[REMOVED]');
  if (role !== 'ADMIN') {
    safe = safe.replace(/STRICTLY CONFIDENTIAL ADMIN ONLY/gi, '[RESTRICTED]');
  }
  return safe;
}
