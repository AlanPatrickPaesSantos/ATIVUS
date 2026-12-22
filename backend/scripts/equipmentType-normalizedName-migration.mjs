#!/usr/bin/env node
/**
 * Migração segura de normalizedName em EquipmentType.
 *
 * Somente leitura por padrão. Escrita apenas com --apply explícito.
 * Não renomeia tipos, não exclui documentos, não altera outros campos,
 * não cria índices/coleções e não resolve colisões automaticamente.
 */

import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

import { normalizeMongoUri, sanitizeMongoErrorMessage } from './ensure-ac-material-catalog-indexes.mjs';

export const COLLECTION_NAME = 'equipmenttypes';

export function normalizeEquipmentTypeName(name) {
  return String(name).normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

export function configureMigrationMongoose(target = mongoose) {
  target.set('autoIndex', false);
  target.set('autoCreate', false);
}

export function parseMigrationArgs(argv) {
  const args = new Set(argv);
  const known = new Set(['--dry-run', '-n', '--apply']);
  const unknown = argv.filter((arg) => !known.has(arg));
  if (unknown.length > 0) {
    throw new Error(`Argumentos inválidos: ${unknown.join(', ')}. Use apenas --dry-run ou --apply.`);
  }

  const dryRun = args.has('--dry-run') || args.has('-n');
  const apply = args.has('--apply');
  if (dryRun && apply) {
    throw new Error('Combinação inválida: --dry-run e --apply são mutuamente exclusivos.');
  }

  return { mode: apply ? 'apply' : 'dry-run' };
}

function hasNormalizedNameValue(value) {
  return typeof value === 'string';
}

function snapshotFingerprint(docs) {
  return JSON.stringify(docs.map((doc) => ({
    id: String(doc._id),
    name: doc.name ?? null,
    normalizedName: hasNormalizedNameValue(doc.normalizedName) ? doc.normalizedName : null,
    active: typeof doc.active === 'boolean' ? doc.active : null,
    description: typeof doc.description === 'string' ? doc.description : null,
  })));
}

export async function readEquipmentTypeDocuments(collection) {
  return collection.find({}, {
    projection: { _id: 1, name: 1, normalizedName: 1, active: 1, description: 1 },
  }).toArray();
}

export function analyzeEquipmentTypeNormalization(docs) {
  const projected = docs.map((doc) => {
    const expectedName = typeof doc.name === 'string' ? normalizeEquipmentTypeName(doc.name) : null;
    if (!expectedName) {
      return {
        id: String(doc._id),
        name: doc.name,
        currentNormalizedName: hasNormalizedNameValue(doc.normalizedName) ? doc.normalizedName : null,
        expectedNormalizedName: null,
        status: 'invalid_name',
      };
    }
    const expectedNormalizedName = expectedName;
    const hasCurrent = hasNormalizedNameValue(doc.normalizedName);
    const status = !hasCurrent
      ? 'missing'
      : doc.normalizedName === expectedNormalizedName
        ? 'correct'
        : 'divergent';
    return {
      id: String(doc._id),
      name: doc.name,
      currentNormalizedName: hasCurrent ? doc.normalizedName : null,
      expectedNormalizedName,
      status,
    };
  });

  const groups = new Map();
  for (const item of projected) {
    if (!item.expectedNormalizedName) continue;
    const group = groups.get(item.expectedNormalizedName) ?? [];
    group.push(item);
    groups.set(item.expectedNormalizedName, group);
  }

  const collisions = [...groups.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([normalizedName, items]) => ({
      normalizedName,
      count: items.length,
      documents: items.map((item) => ({
        id: item.id,
        name: item.name,
        currentNormalizedName: item.currentNormalizedName,
        status: item.status,
      })),
    }))
    .sort((a, b) => a.normalizedName.localeCompare(b.normalizedName, 'pt-BR'));

  const invalidNames = projected.filter((item) => item.status === 'invalid_name');
  const updates = projected.filter((item) => item.status === 'missing' || item.status === 'divergent');

  return {
    total: docs.length,
    withoutNormalizedName: projected.filter((item) => item.status === 'missing').length,
    withNormalizedName: projected.filter((item) => item.status !== 'missing').length,
    divergent: projected.filter((item) => item.status === 'divergent').length,
    correct: projected.filter((item) => item.status === 'correct').length,
    invalidNames,
    collisions,
    updates,
    projected,
    fingerprint: snapshotFingerprint(docs),
  };
}

export function formatMigrationReport(label, analysis) {
  return {
    label,
    collectionExistence: analysis.total > 0 ? 'known' : 'unknown',
    total: analysis.total,
    withoutNormalizedName: analysis.withoutNormalizedName,
    withNormalizedName: analysis.withNormalizedName,
    correct: analysis.correct,
    divergent: analysis.divergent,
    invalidNames: analysis.invalidNames.length,
    collisionGroups: analysis.collisions.length,
    pendingUpdates: analysis.updates.length,
  };
}

async function supportsTransactions(client) {
  try {
    const hello = await client.db('admin').command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

async function readDocsInSession(collection, session) {
  return collection.find({}, {
    projection: { _id: 1, name: 1, normalizedName: 1, active: 1, description: 1 },
    session,
  }).toArray();
}

export async function applyPlannedUpdates({ collection, session, beforeFingerprint }) {
  let applied = 0;
  const currentDocs = await readDocsInSession(collection, session);
  const current = analyzeEquipmentTypeNormalization(currentDocs);

  if (current.fingerprint !== beforeFingerprint) {
    throw new Error('Conjunto de documentos mudou entre diagnóstico e aplicação; migração interrompida para evitar condição de corrida.');
  }
  if (current.invalidNames.length > 0 || current.collisions.length > 0) {
    throw new Error('Estado atual inválido para migração (nome inválido ou colisão detectada).');
  }

  for (const item of current.updates) {
    const result = await collection.updateOne(
      { _id: new mongoose.Types.ObjectId(item.id), name: item.name },
      { $set: { normalizedName: item.expectedNormalizedName } },
      { session },
    );
    if (result.matchedCount !== 1) {
      throw new Error(`Documento não encontrado durante atualização segura: ${item.id}.`);
    }
    applied += result.modifiedCount;
  }
  return { applied, planned: current.updates.length };
}

export async function runEquipmentTypeNormalizedNameMigration({ uri, mode, _beforeApply }) {
  if (mode !== 'dry-run' && mode !== 'apply') {
    throw new Error('Modo inválido. Use dry-run ou apply.');
  }

  const normalizedUri = normalizeMongoUri(uri);
  configureMigrationMongoose(mongoose);

  await mongoose.connect(normalizedUri);
  try {
    const db = mongoose.connection.db;
    const collection = db.collection(COLLECTION_NAME);

    // find() em coleção inexistente retorna cursor vazio sem exigir listCollections
    // nem criar a coleção; vazio e inexistente são indistinguíveis.
    const beforeDocs = await readEquipmentTypeDocuments(collection);
    const before = analyzeEquipmentTypeNormalization(beforeDocs);

    const report = {
      mode,
      ok: false,
      applied: 0,
      before: formatMigrationReport('before', before),
      after: null,
      collisions: before.collisions,
      invalidNames: before.invalidNames,
      plannedUpdates: before.updates.map((item) => ({ id: item.id, name: item.name, expectedNormalizedName: item.expectedNormalizedName, status: item.status })),
    };

    if (before.invalidNames.length > 0) {
      report.error = 'Foram encontrados documentos sem nome string válido ou que normalizam para string vazia; migração interrompida.';
      return report;
    }

    if (before.collisions.length > 0) {
      report.error = 'Colisões detectadas. Nenhuma escrita foi realizada.';
      return report;
    }

    if (mode === 'dry-run') {
      report.ok = true;
      report.after = report.before;
      return report;
    }

    // apply mode
    const client = mongoose.connection.getClient();
    const txSupported = await supportsTransactions(client);
    if (!txSupported) {
      report.error = 'Transações não são suportadas por este destino; migração interrompida para evitar aplicação parcial.';
      return report;
    }

    if (typeof _beforeApply === 'function') {
      await _beforeApply({ collection, beforeFingerprint: before.fingerprint });
    }

    const session = client.startSession();
    try {
      let applied = 0;
      await session.withTransaction(async () => {
        const result = await applyPlannedUpdates({ collection, session, beforeFingerprint: before.fingerprint });
        applied = result.applied;
      }, {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      });
      report.applied = applied;
      report.ok = true;
    } finally {
      await session.endSession();
    }

    const afterDocs = await readEquipmentTypeDocuments(collection);
    const after = analyzeEquipmentTypeNormalization(afterDocs);
    report.after = formatMigrationReport('after', after);

    // Safety check: only normalizedName should have changed; verify no unrelated field changed.
    const beforeById = new Map(beforeDocs.map((doc) => [String(doc._id), doc]));
    for (const doc of afterDocs) {
      const prev = beforeById.get(String(doc._id));
      if (!prev) throw new Error('Documento inesperado após migração.');
      if (doc.name !== prev.name) throw new Error('Migração alterou campo name indevidamente.');
      if ((doc.description ?? '') !== (prev.description ?? '')) throw new Error('Migração alterou campo description indevidamente.');
      if (Boolean(doc.active) !== Boolean(prev.active)) throw new Error('Migração alterou campo active indevidamente.');
    }
    if (afterDocs.length !== beforeDocs.length) throw new Error('Migração alterou quantidade de documentos.');

    return report;
  } finally {
    await mongoose.disconnect();
  }
}

function printHumanReport(result) {
  console.log('=== MIGRAÇÃO normalizedName EquipmentType ===');
  console.log(`Modo: ${result.mode}`);
  console.log('--- BEFORE ---');
  console.log(JSON.stringify(result.before, null, 2));
  if (result.collisions.length > 0) {
    console.log('--- COLISÕES ---');
    console.log(JSON.stringify(result.collisions, null, 2));
  }
  if (result.invalidNames.length > 0) {
    console.log('--- NOMES INVÁLIDOS ---');
    console.log(JSON.stringify(result.invalidNames, null, 2));
  }
  if (result.after) {
    console.log('--- AFTER ---');
    console.log(JSON.stringify(result.after, null, 2));
  }
  console.log(`Aplicados: ${result.applied}`);
  console.log(`Status: ${result.ok ? 'OK' : 'BLOQUEADO'}`);
  if (result.error) console.log(`Motivo: ${result.error}`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseMigrationArgs(argv);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: sanitizeMongoErrorMessage(error) }));
    process.exit(1);
    return;
  }

  if (!env.MONGODB_URI) {
    console.error(JSON.stringify({ ok: false, error: 'MONGODB_URI não definida. Nenhuma conexão foi aberta.' }));
    process.exit(1);
    return;
  }

  const result = await runEquipmentTypeNormalizedNameMigration({ uri: env.MONGODB_URI, mode: args.mode });
  printHumanReport(result);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: sanitizeMongoErrorMessage(error) }));
    process.exit(1);
  });
}
