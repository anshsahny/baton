// Missing-scope detection. Pure: no Forge imports.
//
// Teamwork Graph fails closed: a query touching an object type whose scope the app didn't
// request (or the admin didn't grant) returns success with no rows. An empty result is therefore
// ambiguous, so every query declares the object types it reads and we check them against the
// scopes declared in the manifest. Admin-revoked scopes can't be seen from here; Diagnostics
// (Phase 2) probes for those.

export function scopesForTypes(typeNames: readonly string[], typeScopes: Readonly<Record<string, string>>): { scopes: string[]; unknownTypes: string[] } {
  const scopes = new Set<string>();
  const unknownTypes: string[] = [];
  for (const t of typeNames) {
    const scope = typeScopes[t];
    if (scope) scopes.add(scope);
    else unknownTypes.push(t);
  }
  return { scopes: [...scopes].sort(), unknownTypes };
}

export function missingScopes(required: readonly string[], declared: readonly string[]): string[] {
  const have = new Set(declared);
  return required.filter((s) => !have.has(s));
}

export type ResultDiagnosis = 'has-data' | 'empty' | 'empty-missing-scope' | 'failed';

export interface Diagnosis {
  diagnosis: ResultDiagnosis;
  missingScopes: string[];
}

/**
 * `empty` still means "no data OR an admin withheld a scope": we can only prove the
 * manifest side here.
 */
export function diagnoseResult(result: { ok: boolean; count: number }, required: readonly string[], declared: readonly string[]): Diagnosis {
  const missing = missingScopes(required, declared);
  if (!result.ok) return { diagnosis: 'failed', missingScopes: missing };
  if (result.count > 0) return { diagnosis: 'has-data', missingScopes: missing };
  return { diagnosis: missing.length ? 'empty-missing-scope' : 'empty', missingScopes: missing };
}
