// Reporte les avis des anciens micro-cas sur les cas regroupés qui les
// remplacent, d'après la table de correspondance du plan.
//
//   node scripts/carry-verdicts.mjs --db=<database.sqlite> --plan=<plans/22-….md> --as=<email>
//   node scripts/carry-verdicts.mjs --db=… --plan=… --as=… --apply
//
// Sans `--apply`, il ne fait que dire ce qu'il ferait. À lancer APRÈS l'import
// qui crée les cas regroupés, et sur une copie de la base d'abord.
//
// Il écrit dans la base et non par l'API : l'API pose un avis au nom de qui
// l'appelle, et reprendre ainsi l'avis d'une testeuse le ferait passer pour
// celui de la personne qui lance le script.

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  STATUS_LABEL,
  UNTESTED,
  aggregateStatus,
  carriedVerdict,
  groupByNewRef,
  parseMapping,
} from './lib/carryVerdicts.mjs';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const APPLY = process.argv.includes('--apply');
const DB_PATH = arg('db');
const PLAN_PATH = arg('plan');
const PROJECT_NAME = arg('project');
// Le récapitulatif posé sur chaque cas doit avoir un auteur : l'écran lit
// `comment.User.username` sans garde.
const AUTHOR_EMAIL = arg('as');

if (!DB_PATH || !PLAN_PATH || !AUTHOR_EMAIL || !existsSync(DB_PATH) || !existsSync(PLAN_PATH)) {
  console.error(
    'Usage : node scripts/carry-verdicts.mjs --db=<database.sqlite> --plan=<plan.md> --as=<email> [--project=<nom>] [--apply]'
  );
  process.exit(1);
}

/** Le numéro du plan, tel qu'il ouvre le nom de son dossier : `22 — Trésorerie…`. */
const PLAN_NUMBER = PLAN_PATH.split('/').pop().slice(0, 2);
const MARK = `Avis repris de l'ancien découpage du plan ${PLAN_NUMBER}`;

const groups = groupByNewRef(parseMapping(readFileSync(PLAN_PATH, 'utf-8')));

if (APPLY) {
  const backup = `${DB_PATH}.avant-report-${Date.now()}`;
  copyFileSync(DB_PATH, backup);
  console.log(`Copie de sauvegarde : ${backup}`);
}

const db = new DatabaseSync(DB_PATH, { readOnly: !APPLY });
const all = (sql, ...params) => db.prepare(sql).all(...params);
const get = (sql, ...params) => db.prepare(sql).get(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);
const now = () => new Date().toISOString().replace('T', ' ').replace('Z', ' +00:00');

const projects = all('SELECT id, name FROM projects');
const project = PROJECT_NAME
  ? projects.find((p) => p.name === PROJECT_NAME)
  : (projects.findLast((p) => /focus/i.test(p.name)) ?? projects.at(-1));
if (!project) {
  console.error('Projets disponibles :', projects.map((p) => p.name).join(' | '));
  process.exit(1);
}

// Les identifiants se répètent d'un plan à l'autre (REV existe dans le 05) :
// on ne cherche que sous le dossier du plan.
const folders = all('SELECT id, name, parentFolderId FROM folders WHERE projectId = ?', project.id);
const planFolder = folders.find((f) => !f.parentFolderId && f.name.startsWith(`${PLAN_NUMBER} — `));
if (!planFolder) {
  console.error(`Aucun dossier « ${PLAN_NUMBER} — … » dans le projet ${project.name}.`);
  process.exit(1);
}
const inPlan = new Set([planFolder.id]);
for (let grew = true; grew; ) {
  grew = false;
  for (const f of folders) {
    if (f.parentFolderId && inPlan.has(f.parentFolderId) && !inPlan.has(f.id)) {
      inPlan.add(f.id);
      grew = true;
    }
  }
}
const caseByRef = new Map();
for (const c of all('SELECT id, folderId, title FROM cases')) {
  if (!inPlan.has(c.folderId)) continue;
  const ref = c.title.split(' — ')[0].trim();
  if (caseByRef.has(ref)) {
    console.error(`${ref} existe deux fois sous le plan ${PLAN_NUMBER} : arbitrer avant de reporter.`);
    process.exit(1);
  }
  caseByRef.set(ref, c.id);
}
const missingNew = [...groups.keys()].filter((ref) => !caseByRef.has(ref));
if (missingNew.length > 0) {
  console.error(`Cas regroupés absents de l'outil — l'import n'a pas tourné ? ${missingNew.join(', ')}`);
  process.exit(1);
}

const author = get('SELECT id FROM users WHERE email = ?', AUTHOR_EMAIL);
if (!author) {
  console.error(`Aucun compte ${AUTHOR_EMAIL} dans l'outil.`);
  process.exit(1);
}
const username = new Map(all('SELECT id, username FROM users').map((u) => [u.id, u.username]));
const who = (userId) => username.get(userId) ?? 'compte supprimé';
const stats = { verdicts: 0, cases: 0, comments: 0, attachments: 0, incomplete: 0, kept: 0 };

const runCaseOf = (runId, caseId) => get('SELECT * FROM runCases WHERE runId = ? AND caseId = ?', runId, caseId);

const carryCase = (runRow, newRef, entries) => {
  const oldRefs = [...new Set(entries.map((e) => e.oldRef))];
  const olds = oldRefs
    .map((ref) => ({ ref, caseId: caseByRef.get(ref) }))
    .map((o) => ({ ...o, runCase: o.caseId ? runCaseOf(runRow.id, o.caseId) : null }))
    .filter((o) => o.runCase);
  if (olds.length === 0) return;

  const verdicts = olds.flatMap((o) =>
    all('SELECT userId, status FROM runCaseVerdicts WHERE runCaseId = ?', o.runCase.id).map((v) => ({
      ...v,
      ref: o.ref,
    }))
  );
  const comments = olds.flatMap((o) =>
    all(
      "SELECT id, content FROM comments WHERE commentableType = 'RunCase' AND commentableId = ? AND content NOT LIKE '[ancien %'",
      o.runCase.id
    ).map((c) => ({ ...c, ref: o.ref }))
  );
  const attachments = olds.flatMap((o) =>
    all('SELECT id, attachmentId FROM runCaseAttachments WHERE runCaseId = ?', o.runCase.id)
  );
  if (verdicts.length === 0 && comments.length === 0 && attachments.length === 0) return;

  let target = runCaseOf(runRow.id, caseByRef.get(newRef));
  if (
    target &&
    get(
      "SELECT 1 FROM comments WHERE commentableType = 'RunCase' AND commentableId = ? AND content LIKE ?",
      target.id,
      `${MARK}%`
    )
  ) {
    return; // déjà reporté
  }

  const stepOf = (ref) =>
    entries
      .filter((e) => e.oldRef === ref)
      .map((e) => e.step)
      .join(' et ');
  const lines = [];
  const userIds = [...new Set(verdicts.map((v) => v.userId))];
  const carried = [];
  for (const userId of userIds) {
    const byRef = new Map(verdicts.filter((v) => v.userId === userId).map((v) => [v.ref, v.status]));
    const status = carriedVerdict(oldRefs, byRef);
    const detail = oldRefs
      .map((ref) => `étape ${stepOf(ref)} ← ${ref} : ${STATUS_LABEL[byRef.get(ref)] ?? 'pas d’avis'}`)
      .join(' ; ');
    if (status === null) {
      stats.incomplete += 1;
      lines.push(`${who(userId)} — non repris, toutes les étapes n'ont pas été jouées (${detail}).`);
      continue;
    }
    const existing =
      target && get('SELECT status FROM runCaseVerdicts WHERE runCaseId = ? AND userId IS ?', target.id, userId);
    if (existing) {
      stats.kept += 1;
      lines.push(`${who(userId)} — avis déjà posé sur ${newRef}, gardé (${detail}).`);
      continue;
    }
    carried.push({ userId, status });
    lines.push(`${who(userId)} — ${STATUS_LABEL[status]} (${detail}).`);
  }

  console.log(`\n[${runRow.name}] ${newRef} ← ${oldRefs.join(', ')}`);
  for (const line of lines) console.log(`  ${line}`);
  if (comments.length) console.log(`  ${comments.length} commentaire(s) et ${attachments.length} pièce(s) déplacés`);
  else if (attachments.length) console.log(`  ${attachments.length} pièce(s) déplacée(s)`);
  stats.cases += 1;
  stats.verdicts += carried.length;
  stats.comments += comments.length;
  stats.attachments += attachments.length;
  if (!APPLY) return;

  if (!target) {
    const assignees = [...new Set(olds.map((o) => o.runCase.assigneeUserId))];
    run(
      'INSERT INTO runCases (runId, caseId, status, assigneeUserId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
      runRow.id,
      caseByRef.get(newRef),
      UNTESTED,
      assignees.length === 1 ? assignees[0] : null,
      now(),
      now()
    );
    target = runCaseOf(runRow.id, caseByRef.get(newRef));
  }
  for (const { userId, status } of carried) {
    run(
      'INSERT INTO runCaseVerdicts (runCaseId, userId, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)',
      target.id,
      userId,
      status,
      now(),
      now()
    );
  }
  const statuses = all('SELECT status FROM runCaseVerdicts WHERE runCaseId = ?', target.id).map((v) => v.status);
  run('UPDATE runCases SET status = ?, updatedAt = ? WHERE id = ?', aggregateStatus(statuses), now(), target.id);
  // Les commentaires gardent leur auteur ; le préfixe dit de quelle étape ils parlent.
  for (const c of comments) {
    run(
      'UPDATE comments SET commentableId = ?, content = ?, updatedAt = ? WHERE id = ?',
      target.id,
      `[ancien ${c.ref} · étape ${stepOf(c.ref)}] ${c.content}`,
      now(),
      c.id
    );
  }
  for (const a of attachments) {
    run(
      'INSERT OR IGNORE INTO runCaseAttachments (runCaseId, attachmentId, createdAt, updatedAt) VALUES (?, ?, ?, ?)',
      target.id,
      a.attachmentId,
      now(),
      now()
    );
    run('DELETE FROM runCaseAttachments WHERE id = ?', a.id);
  }
  run(
    "INSERT INTO comments (commentableType, commentableId, userId, content, createdAt, updatedAt) VALUES ('RunCase', ?, ?, ?, ?, ?)",
    target.id,
    author.id,
    `${MARK} :\n${lines.map((l) => `- ${l}`).join('\n')}`,
    now(),
    now()
  );
};

const runs = all('SELECT id, name FROM runs WHERE projectId = ? ORDER BY id', project.id);
if (APPLY) db.exec('BEGIN');
try {
  for (const runRow of runs) {
    for (const [newRef, entries] of groups) carryCase(runRow, newRef, entries);
  }
  if (APPLY) db.exec('COMMIT');
} catch (error) {
  if (APPLY) db.exec('ROLLBACK');
  console.error('\nÉchec, rien n’a été écrit :', error.message);
  process.exit(1);
}

console.log(
  `\n${stats.cases} cas regroupés touchés · ${stats.verdicts} avis repris · ${stats.incomplete} non repris (étapes manquantes) · ` +
    `${stats.kept} déjà posés · ${stats.comments} commentaires · ${stats.attachments} pièces`
);
console.log(
  APPLY
    ? 'Écrit. Les anciens cas gardent leurs avis : `extra-cases.mjs` les listera, à supprimer une fois relus.'
    : 'Rien n’a été écrit. Relancer avec --apply pour reporter.'
);
