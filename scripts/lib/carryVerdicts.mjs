// Ce qu'un cas regroupé hérite des micro-cas qu'il remplace.
//
// Logique pure, tenue par des tests : une erreur ici ne se voit pas à l'écran,
// elle met au vert un cas que personne n'a vu en entier.

export const UNTESTED = 0;
export const PASSED = 1;
export const FAILED = 2;
export const RETEST = 3;
export const SKIPPED = 4;

export const STATUS_LABEL = {
  [PASSED]: 'Réussi',
  [FAILED]: 'Échoué',
  [RETEST]: 'À rejouer',
  [SKIPPED]: 'Ignoré',
};

const REF = /[A-Z]{3,5}-\d{2}/g;

/**
 * La table « Correspondance des anciens identifiants » d'un plan regroupé.
 *
 * `| AVA-07 | AVA-19 et AVA-20 | 2 (brouillons) et 3 (confirmation) |` donne deux
 * entrées : un ancien cas peut nourrir deux étapes de deux cas.
 */
export const parseMapping = (markdown) => {
  const start = markdown.indexOf('## Correspondance des anciens identifiants');
  if (start === -1) {
    throw new Error('Le plan ne porte pas de section « Correspondance des anciens identifiants ».');
  }
  const entries = [];
  for (const line of markdown.slice(start).split('\n')) {
    const cells = line.match(/^\|\s*([A-Z]{3,5}-\d{2})\s*\|([^|]+)\|([^|]+)\|\s*$/);
    if (!cells) continue;
    const targets = cells[2].match(REF) ?? [];
    const steps = (cells[3].match(/\d+/g) ?? []).map(Number);
    if (targets.length === 0 || steps.length === 0) {
      throw new Error(`Ligne de correspondance illisible : ${line}`);
    }
    if (targets.length === 1) {
      for (const step of steps) entries.push({ oldRef: cells[1], newRef: targets[0], step });
      continue;
    }
    if (targets.length !== steps.length) {
      throw new Error(`Autant de cas que d'étapes attendus : ${line}`);
    }
    targets.forEach((newRef, i) => entries.push({ oldRef: cells[1], newRef, step: steps[i] }));
  }
  return entries;
};

/** Les anciens cas de chaque nouveau cas, dans l'ordre des étapes. */
export const groupByNewRef = (entries) => {
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.newRef)) groups.set(entry.newRef, []);
    groups.get(entry.newRef).push(entry);
  }
  for (const list of groups.values()) list.sort((a, b) => a.step - b.step);
  return groups;
};

/**
 * L'avis d'UNE personne sur le cas regroupé, d'après ses avis sur les anciens.
 *
 * Un échec sur une seule étape fait échouer le cas, qu'elle ait joué le reste
 * ou non. Sinon, l'avis ne se reprend que si elle a donné un avis sur CHAQUE
 * ancien cas : un vert sur trois étapes sur quatre n'est pas un cas vu.
 * Retourne `null` quand rien ne se reprend.
 */
export const carriedVerdict = (oldRefs, verdictByOldRef) => {
  const given = oldRefs.map((ref) => verdictByOldRef.get(ref)).filter((s) => s && s !== UNTESTED);
  if (given.includes(FAILED)) return FAILED;
  if (given.length < oldRefs.length) return null;
  if (given.includes(RETEST)) return RETEST;
  if (given.includes(SKIPPED)) return SKIPPED;
  return PASSED;
};

/** Même ordre de gravité que le serveur (`verdictAggregate.js`). */
const SEVERITY = [FAILED, RETEST, PASSED, SKIPPED];

export const aggregateStatus = (statuses) => {
  const given = statuses.filter((s) => s !== UNTESTED);
  if (given.length === 0) return UNTESTED;
  return SEVERITY.find((s) => given.includes(s)) ?? UNTESTED;
};
