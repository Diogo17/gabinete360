// ============================================================================
// Password Security & HaveIBeenPwned (k-anonymity) Protection
// ============================================================================

const COMMON_LEAKED_PASSWORDS = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'admin123',
  'admin@123',
  'qwerty123',
  'gabinete123',
  'vereador123',
  'mudar123',
  'trocar123',
  'brasil123',
  'januaria123',
]);

export interface PasswordSecurityResult {
  ok: boolean;
  error?: string;
  breached?: boolean;
  breachCount?: number;
  checkedRemote?: boolean;
}

/**
 * Validates baseline institutional password strength (min 8 chars + complexity).
 */
export function validatePasswordStrength(password: string): { ok: boolean; error?: string } {
  const value = password ?? '';
  if (value.length < 8) {
    return {
      ok: false,
      error: 'A senha deve possuir no mínimo 8 caracteres.',
    };
  }
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/[0-9]/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    return {
      ok: false,
      error:
        'Use uma senha forte com letras maiúsculas, minúsculas, números e pelo menos um símbolo (ex.: @ # ! $).',
    };
  }
  return { ok: true };
}

async function sha1HexUpper(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/**
 * Verifies against HaveIBeenPwned Pwned Passwords using k-anonymity (5-char SHA-1 prefix).
 * Never sends the password or full hash over the network.
 */
export async function checkLeakedPasswordHibp(password: string): Promise<PasswordSecurityResult> {
  const normalized = (password ?? '').trim();
  if (!normalized) {
    return { ok: false, error: 'Informe uma senha válida.' };
  }

  if (COMMON_LEAKED_PASSWORDS.has(normalized.toLowerCase())) {
    return {
      ok: false,
      breached: true,
      error:
        'Esta senha é muito comum ou consta em listas públicas de senhas vazadas. Escolha outra senha exclusiva.',
      checkedRemote: false,
    };
  }

  try {
    const hash = await sha1HexUpper(normalized);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);

    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      method: 'GET',
      headers: {
        'Add-Padding': 'true',
        'User-Agent': 'Gabinete360-AuthGuard/1.0',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(3500),
    });

    if (!res.ok) {
      return { ok: true, breached: false, checkedRemote: false };
    }

    const body = await res.text();
    for (const line of body.split(/\r?\n/)) {
      const [lineSuffix, rawCount] = line.split(':');
      if (lineSuffix?.trim().toUpperCase() === suffix) {
        const count = Number.parseInt((rawCount || '0').trim(), 10) || 0;
        if (count > 0) {
          return {
            ok: false,
            breached: true,
            breachCount: count,
            checkedRemote: true,
            error:
              'Proteção contra senhas vazadas (HaveIBeenPwned): esta senha apareceu em vazamentos públicos conhecidos. Defina uma senha inédita.',
          };
        }
      }
    }

    return { ok: true, breached: false, breachCount: 0, checkedRemote: true };
  } catch {
    // Fail open only on transient remote timeout/offline so administration isn't blocked after local policy passes
    return { ok: true, breached: false, checkedRemote: false };
  }
}

/**
 * Full institutional password security check (strength + HaveIBeenPwned leaked-password check).
 */
export async function assertPasswordSecurity(password: string): Promise<PasswordSecurityResult> {
  const strength = validatePasswordStrength(password);
  if (!strength.ok) {
    return { ok: false, error: strength.error };
  }
  return checkLeakedPasswordHibp(password);
}
