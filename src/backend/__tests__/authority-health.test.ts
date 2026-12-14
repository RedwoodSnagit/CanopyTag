import { describe, expect, it } from 'vitest';
import { checkAuthorityHealth } from '../../shared/types';

describe('checkAuthorityHealth', () => {
  it('returns health for canonical authority levels', () => {
    const health = checkAuthorityHealth({
      authorityLevel: 'guideline',
      validity: 3,
      clarity: 3,
      completeness: 2,
      stability: 2,
    });

    expect(health).toMatchObject({
      authorityLevel: 'guideline',
      expectedRange: [8, 16],
      aggregate: 10,
      status: 'healthy',
    });
  });

  it('reserves authority bands for complete ratings regardless of subtotal', () => {
    const card = { authorityLevel: 'idea' as const };
    expect(checkAuthorityHealth(card)?.status).toBe('unscored');
    expect(checkAuthorityHealth({ authorityLevel: 'standard', stability: 5 }))
      .toMatchObject({ status: 'partial', scoredCount: 1 });
    const partial = { ...card, completeness: 5, clarity: 5, validity: 5, scoresReviewed: true };
    expect(checkAuthorityHealth(partial)).toMatchObject({ status: 'partial', scoredCount: 3 });
    expect(checkAuthorityHealth({ ...partial, stability: 4 })?.status).toBe('promotion-candidate');
    expect(checkAuthorityHealth({
      authorityLevel: 'standard', validity: 1, clarity: 1, completeness: 1, stability: 1,
    })?.status).toBe('underscored');
  });

  it('rejects non-canonical authority values', () => {
    const health = checkAuthorityHealth({
      authorityLevel: 'exploration',
      validity: 4,
      clarity: 4,
      completeness: 4,
      stability: 4,
    } as any);

    expect(health).toBeNull();
  });
});
