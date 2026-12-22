import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

import { validateCatalogDestination } from './ac-material-catalog-index-safety.mjs';
import { normalizeMongoUri, sanitizeMongoErrorMessage } from './ensure-ac-material-catalog-indexes.mjs';

/**
 * Script de verificação de auditoria do catálogo de materiais AC.
 * Executa uma consulta exclusivamente de leitura para validar a persistência
 * dos eventos de homologação. O destino é validado antes de qualquer conexão.
 */

export function configureAuditMongoose(target = mongoose) {
  target.set('autoIndex', false);
  target.set('autoCreate', false);
}

export function validateAuditDestination(uri, expectedHost) {
  const normalized = normalizeMongoUri(uri);
  const parsed = new URL(normalized);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  validateCatalogDestination({ host: parsed.hostname, database, expectedHost });

  return { uri: normalized, database, host: parsed.hostname };
}

async function checkAudit() {
  const rawUri = process.env.MONGODB_URI;
  if (!rawUri) {
    console.error('Erro: MONGODB_URI não definida.');
    process.exit(1);
    return;
  }

  let destination;
  try {
    destination = validateAuditDestination(rawUri, process.env.ATLAS_EXPECTED_HOST);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: sanitizeMongoErrorMessage(error) }, null, 2));
    process.exit(1);
    return;
  }

  try {
    configureAuditMongoose();
    await mongoose.connect(destination.uri);

    // Definindo schema mínimo apenas para leitura
    const auditSchema = new mongoose.Schema({
      action: String,
      module: String,
      entity: {
        type: { type: String },
        id: String,
        label: String
      },
      createdAt: Date
    }, { collection: 'auditevents' });

    const AuditEvent = mongoose.model('AuditCheck', auditSchema);

    const labels = [
      'HML - Tipo de Material',
      'HML - Marca de Material',
      'HML - Modelo de Material'
    ];

    const results = await AuditEvent.find({
      module: 'ac',
      action: 'ac.material_catalog.create',
      'entity.label': { $in: labels }
    })
      .select('action entity.type entity.label entity.id createdAt')
      .sort({ createdAt: -1 })
      .lean()
      .exec();

    console.log(JSON.stringify({
      ok: true,
      database: destination.database,
      foundCount: results.length,
      events: results.map(ev => ({
        action: ev.action,
        entityType: ev.entity?.type,
        entityLabel: ev.entity?.label,
        entityId: ev.entity?.id,
        createdAt: ev.createdAt
      }))
    }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({
      ok: false,
      error: sanitizeMongoErrorMessage(error instanceof Error ? error.message : error)
    }, null, 2));
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void checkAudit();
}
