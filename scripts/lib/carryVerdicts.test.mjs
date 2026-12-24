import { describe, it, expect } from 'vitest';
import {
  FAILED,
  PASSED,
  RETEST,
  SKIPPED,
  aggregateStatus,
  carriedVerdict,
  groupByNewRef,
  parseMapping,
} from './carryVerdicts.mjs';

const PLAN = `# Plan

| Cas | Dev | Staging |
|---|---|---|
| **CPT-11** Créer | ⬜ | ⬜ |

## Correspondance des anciens identifiants

| Ancien | Nouveau | Étape |
|---|---|---|
| CPT-01 | CPT-11 | 1 |
| CPT-02 | CPT-11 | 2 |
| BES-15 | BES-20 | 3 et 4 |
| AVA-07 | AVA-19 et AVA-20 | 2 (brouillons) et 3 (confirmation) |
`;

describe('la table de correspondance', () => {
  it('ne lit que la section de correspondance, pas les cas du plan', () => {
    const refs = parseMapping(PLAN).map((e) => e.oldRef);
    expect(refs).not.toContain('CPT-11');
  });

  it('donne une entrée par étape quand un ancien cas en nourrit deux', () => {
    expect(parseMapping(PLAN).filter((e) => e.oldRef === 'BES-15')).toEqual([
      { oldRef: 'BES-15', newRef: 'BES-20', step: 3 },
      { oldRef: 'BES-15', newRef: 'BES-20', step: 4 },
    ]);
  });

  it('apparie cas et étapes quand un ancien cas se partage entre deux cas', () => {
    expect(parseMapping(PLAN).filter((e) => e.oldRef === 'AVA-07')).toEqual([
      { oldRef: 'AVA-07', newRef: 'AVA-19', step: 2 },
      { oldRef: 'AVA-07', newRef: 'AVA-20', step: 3 },
    ]);
  });

  it('refuse un plan sans correspondance plutôt que de ne rien reprendre en silence', () => {
    expect(() => parseMapping('# Plan sans table')).toThrow();
  });

  it('range les anciens cas par nouveau cas, dans l’ordre des étapes', () => {
    const groups = groupByNewRef(parseMapping(PLAN));
    expect(groups.get('CPT-11').map((e) => e.oldRef)).toEqual(['CPT-01', 'CPT-02']);
  });
});

describe('l’avis repris pour une personne', () => {
  const refs = ['A-01', 'A-02', 'A-03'].map((r) => r.replace('A', 'AAA'));
  const avis = (...statuses) => new Map(refs.map((r, i) => [r, statuses[i]]));

  it('ne met au vert que si chaque étape a été vue verte', () => {
    expect(carriedVerdict(refs, avis(PASSED, PASSED, PASSED))).toBe(PASSED);
  });

  it('ne reprend rien quand une étape n’a pas été jouée', () => {
    expect(carriedVerdict(refs, avis(PASSED, PASSED, undefined))).toBeNull();
  });

  it('fait échouer le cas sur une seule étape échouée, même incomplète', () => {
    expect(carriedVerdict(refs, avis(PASSED, FAILED, undefined))).toBe(FAILED);
  });

  it('préfère « à rejouer » à « ignoré », et les deux au vert', () => {
    expect(carriedVerdict(refs, avis(PASSED, SKIPPED, RETEST))).toBe(RETEST);
    expect(carriedVerdict(refs, avis(PASSED, SKIPPED, PASSED))).toBe(SKIPPED);
  });
});

describe('le statut agrégé', () => {
  it('suit la gravité du serveur : un échec l’emporte sur tout', () => {
    expect(aggregateStatus([PASSED, FAILED, SKIPPED])).toBe(FAILED);
    expect(aggregateStatus([SKIPPED, PASSED])).toBe(PASSED);
    expect(aggregateStatus([])).toBe(0);
  });
});
