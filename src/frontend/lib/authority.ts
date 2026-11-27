import type { AuthorityLevel } from '../../shared/types';

export interface AuthorityLevelDisplay {
  value: AuthorityLevel;
  label: string;
  canonicalLabel: string;
  description: string;
}

export const AUTHORITY_HELP_TEXT =
  'Authority is hierarchy within a declared scope. If two applicable sources conflict, prefer the higher-authority source. Check implementation, adoption, and readiness separately.';

export const AUTHORITY_LEVELS: AuthorityLevelDisplay[] = [
  {
    value: 'idea',
    label: 'Idea',
    canonicalLabel: 'Idea',
    description: 'Exploratory material for consideration.',
  },
  {
    value: 'blueprint',
    label: 'Blueprint',
    canonicalLabel: 'Blueprint',
    description: 'A proposed design or implementation direction.',
  },
  {
    value: 'guideline',
    label: 'Guide',
    canonicalLabel: 'Guideline',
    description: 'Recommended practice for a declared scope.',
  },
  {
    value: 'specification',
    label: 'Spec',
    canonicalLabel: 'Specification',
    description: 'Requirements or contracts for a declared scope; implementation and readiness need separate evidence.',
  },
  {
    value: 'standard',
    label: 'Standard',
    canonicalLabel: 'Standard',
    description: 'The governing source for a declared scope.',
  },
];

export function authorityLevelDisplay(value?: string): AuthorityLevelDisplay | undefined {
  return AUTHORITY_LEVELS.find(level => level.value === value);
}

export function authorityRank(value?: string): number {
  return AUTHORITY_LEVELS.findIndex(level => level.value === value) + 1;
}

export function formatAuthorityLabel(value?: string, compact = false): string {
  const level = authorityLevelDisplay(value);
  if (!level) return value ?? '-';
  return compact ? level.label : level.canonicalLabel;
}
