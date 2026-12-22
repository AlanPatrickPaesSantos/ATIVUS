#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import mongoose from 'mongoose'

import {
  EXPECTED_CATALOG_INDEXES,
  TARGET_DATABASE,
  TARGET_HOST,
  classifyCatalogIndexes,
  duplicateGroupsFor,
  validateApprovedCatalogPlan,
  validateCatalogDestination,
  validateCatalogApplyArguments,
} from './ac-material-catalog-index-safety.mjs'

function parseArguments(argv) {
  return {
    apply: argv.includes('--apply-indexes'),
    backupConfirmed: argv.includes('--backup-confirmed'),
    restoreTested: argv.includes('--restore-tested'),
    environmentConfirmed: argv.includes('--confirm-environment'),
    help: argv.includes('--help') || argv.includes('-h'),
  }
}

function usage() {
  return [
    'Uso:',
    '  MONGODB_URI="$MONGODB_URI" node backend/scripts/ensure-ac-material-catalog-indexes.mjs',
    '  MONGODB_URI="$MONGODB_URI" node backend/scripts/ensure-ac-material-catalog-indexes.mjs --apply-indexes --backup-confirmed --restore-tested --confirm-environment',
    '  MONGODB_URI="$MONGODB_URI" node backend/scripts/ensure-ac-material-catalog-indexes.mjs --diagnose-uri',
    '',
    'O modo padrão é exclusivamente read-only.',
    '--apply-indexes cria apenas collections e índices ausentes; nunca remove ou altera documentos.',
    '--apply-indexes exige backup, restauração testada e confirmação explícita do ambiente.',
    'ATLAS_EXPECTED_HOST deve ser clusterativus.cb3khno.mongodb.net.',
  ].join('\n')
}

export function sanitizeMongoErrorMessage(value) {
  return String(value)
    .replace(/mongodb(?:\+srv)?:\/\/[^\s'"\`]+/gi, '[URI omitida]')
    .replace(/(password|passwd|pwd)=([^&\s]+)/gi, '$1=[omitido]')
    .replace(/("?(?:password|passwd|pwd|token|secret)"?\s*[:=]\s*)[^,}\s]+/gi, '$1[omitido]')
    .trim()
}

export function sanitizedError(output) {

  try {
    const parsed = JSON.parse(String(output).trim())
    if (parsed && typeof parsed === 'object' && ('errorCategory' in parsed || 'errorPhase' in parsed)) {
      return JSON.stringify({
        createdCollections: Array.isArray(parsed.createdCollections) ? parsed.createdCollections : [],
        createdIndexes: Array.isArray(parsed.createdIndexes) ? parsed.createdIndexes : [],
        errorPhase: parsed.errorPhase ?? 'unknown',
        errorCategory: parsed.errorCategory ?? 'unknown',
        errorName: parsed.errorName ?? 'unknown',
        errorCode: parsed.errorCode ?? null,
        errorMessage: sanitizeMongoErrorMessage(parsed.errorMessage ?? 'mensagem não fornecida'),
      })
    }
  } catch {
    // Saída não estruturada: sanitiza e preserva somente texto operacional.
  }
  return sanitizeMongoErrorMessage(output)
}

export function normalizeMongoUri(value) {
  if (typeof value !== 'string') throw new Error('MONGODB_URI deve ser uma string.')
  const normalized = value.trim()
  if (!normalized) throw new Error('MONGODB_URI está vazia.')
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/.test(value)) {
    throw new Error('MONGODB_URI contém caracteres de controle inválidos.')
  }
  if (normalized.includes('\\')) {
    throw new Error('MONGODB_URI contém barra invertida não escapada.')
  }
  if (normalized.startsWith('"') || normalized.endsWith('"') || normalized.startsWith("'") || normalized.endsWith("'")) {
    throw new Error('MONGODB_URI não pode conter aspas externas.')
  }

  let parsed
  try {
    parsed = new URL(normalized)
  } catch {
    throw new Error('MONGODB_URI possui formato inválido.')
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error('MONGODB_URI deve usar mongodb:// ou mongodb+srv:// com host válido.')
  }
  if (/%(?![0-9a-f]{2})/i.test(normalized)) {
    throw new Error('MONGODB_URI possui escape percentual inválido.')
  }
  try {
    const client = new mongoose.mongo.MongoClient(normalized)
    void client.options
    void client.close()
  } catch {
    throw new Error('MONGODB_URI rejeitada pelo parser de connection string do MongoDB.')
  }
  return normalized
}

export function describeMongoUri(value) {
  const raw = typeof value === 'string' ? value : ''
  const trimmed = raw.trim()
  const diagnostic = {
    length: raw.length,
    leadingWhitespace: raw.length !== raw.trimStart().length,
    trailingWhitespace: raw.length !== raw.trimEnd().length,
    surroundingQuotes: /^['"]|['"]$/.test(trimmed),
    controlCharacters: /[\u0000-\u001F\u007F\uFEFF]/.test(raw),
    backslash: raw.includes('\\'),
    invalidPercentEscape: /%(?![0-9a-f]{2})/i.test(raw),
  }
  try {
    const parsed = new URL(trimmed)
    let driverParser = 'accepted'
    try {
      const client = new mongoose.mongo.MongoClient(trimmed)
      void client.options
      void client.close()
    } catch (error) {
      driverParser = error?.name === 'MongoParseError' ? 'mongo-parse-error' : 'driver-error'
    }
    return {
      ...diagnostic,
      protocol: parsed.protocol,
      host: parsed.hostname,
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
      hasUsername: Boolean(parsed.username),
      hasPassword: Boolean(parsed.password),
      parameters: [...parsed.searchParams.keys()],
      urlAccepted: true,
      driverParser,
    }
  } catch {
    return { ...diagnostic, urlAccepted: false }
  }
}

export function buildCatalogMongoInvocation(script, environment = process.env) {
  return {
    command: 'mongosh',
    args: ['--nodb', '--quiet', '--eval', script],
    options: {
      encoding: 'utf8',
      env: {
        ...environment,
        ...(environment.MONGODB_URI ? { MONGODB_URI: normalizeMongoUri(environment.MONGODB_URI) } : {}),
      },
      shell: false,
    },
  }
}

function runMongoScript(script) {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI não está definida; nenhum comando foi enviado ao MongoDB.')
  const invocation = buildCatalogMongoInvocation(script)
  const result = spawnSync(invocation.command, invocation.args, invocation.options)
  if (result.error) throw new Error(`Não foi possível executar mongosh: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`mongosh falhou: ${sanitizedError(result.stderr || result.stdout || 'erro sem detalhes')}`)
  try { return JSON.parse(result.stdout.trim()) } catch { throw new Error('mongosh não retornou JSON operacional válido; saída omitida por segurança.') }
}

function validateProcessDestination() {
  const normalized = normalizeMongoUri(process.env.MONGODB_URI)
  const parsed = new URL(normalized)
  validateCatalogDestination({
    host: parsed.hostname,
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    expectedHost: process.env.ATLAS_EXPECTED_HOST,
  })
}

function runDiagnostic() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI não está definida; nenhum comando foi enviado ao MongoDB.')
  const shell = spawnSync('mongosh', ['--version'], { encoding: 'utf8', env: { ...process.env }, shell: false })
  console.log(JSON.stringify({
    uri: describeMongoUri(process.env.MONGODB_URI),
    mongoshVersion: shell.status === 0 ? shell.stdout.trim() : 'indisponível',
  }))
}

function readScript() {
  return `
const target = connect(process.env.MONGODB_URI)
const names = target.getCollectionNames()
const collections = {}
for (const name of ['equipmenttypes', 'equipmentcatalogitems']) {
  if (!names.includes(name)) { collections[name] = null; continue }
  const collection = target.getCollection(name)
  collections[name] = { indexes: collection.getIndexes(), count: collection.countDocuments() }
}
const duplicateCounts = { name: [], normalizedName: [], kindScopeKey: [] }
if (names.includes('equipmenttypes')) duplicateCounts.name = target.getCollection('equipmenttypes').aggregate([
  { $group: { _id: '$name', count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
  { $count: 'groups' }
]).toArray()
if (names.includes('equipmenttypes')) duplicateCounts.normalizedName = target.getCollection('equipmenttypes').aggregate([
  { $match: { normalizedName: { $type: 'string' } } },
  { $group: { _id: '$normalizedName', count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]).toArray()
if (names.includes('equipmentcatalogitems')) duplicateCounts.kindScopeKey = target.getCollection('equipmentcatalogitems').aggregate([
  { $group: { _id: { kind: '$kind', scopeKey: '$scopeKey' }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]).toArray()
print(JSON.stringify({ database: target.getName(), collections, duplicateCounts }))
`
}

export function buildCatalogCreateScript(missing) {
  const sanitizerSource = sanitizeMongoErrorMessage.toString()
  return `
${sanitizerSource}
const target = connect(process.env.MONGODB_URI)
if (target.getName() !== ${JSON.stringify(TARGET_DATABASE)}) throw new Error('Banco de destino inválido.')
const createdCollections = []
const createdIndexes = []
let errorPhase = 'createCollection'
try {
  for (const collectionName of ${JSON.stringify([...new Set(missing.map((index) => index.collection))])}) {
    const collectionExists = target.getCollectionNames().includes(collectionName)
    if (collectionName === 'equipmenttypes') {
      if (!collectionExists) throw new Error('equipmenttypes ausente; criação automática bloqueada.')
      continue
    }
    if (collectionName !== 'equipmentcatalogitems') throw new Error('Coleção fora do escopo de provisionamento.')
    if (!collectionExists) {
      target.createCollection(collectionName)
      createdCollections.push(collectionName)
    }
  }
  errorPhase = 'createIndex'
  for (const index of ${JSON.stringify(missing)}) {
    target.getCollection(index.collection).createIndex(index.key, { name: index.name, ...(index.options ?? {}) })
    createdIndexes.push(index.name)
  }
} catch (error) {
  print(JSON.stringify({
    createdCollections,
    createdIndexes,
    errorPhase,
    errorCategory: error?.name ?? 'unknown',
    errorName: error?.name ?? 'unknown',
    errorCode: error?.code ?? null,
    errorMessage: sanitizeMongoErrorMessage(error?.message ?? 'mensagem não fornecida'),
  }))
  quit(42)
}
print(JSON.stringify({ createdCollections, createdIndexes }))
`
}

function inspectReport(report) {
  const actual = Object.values(report.collections).flatMap((collection) => collection?.indexes ?? [])
  const comparison = classifyCatalogIndexes(EXPECTED_CATALOG_INDEXES, actual)
  const duplicates = duplicateGroupsFor(EXPECTED_CATALOG_INDEXES, report.duplicateCounts)
  return { ...report, comparison, duplicates }
}

export function formatCatalogReport(report) {
  const names = (items) => items.length ? items.map((item) => item.name).join(', ') : 'nenhum'
  const absent = Object.entries(report.collections).filter(([, value]) => value === null).map(([name]) => `${name}: coleção ausente`)
  const duplicateBlocks = report.duplicates.filter((item) => item.duplicateCount > 0).map((item) => `${item.name}: ${item.duplicateCount}`)
  return [
    `Banco validado: ${report.database}`,
    ...absent,
    `Corretos: ${names(report.comparison.present.map(({ expected }) => expected))}`,
    `Ausentes: ${names(report.comparison.missing)}`,
    `Conflitantes: ${names(report.comparison.incompatible.map(({ expected }) => expected))}`,
    `Duplicidades bloqueadoras: ${duplicateBlocks.length ? duplicateBlocks.join(', ') : 'nenhuma'}`,
  ].join('\n')
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv)
  if (options.help) { console.log(usage()); return 0 }
  if (argv.includes('--diagnose-uri')) { runDiagnostic(); return 0 }
  validateCatalogApplyArguments(options)
  validateProcessDestination()
  let report = inspectReport(runMongoScript(readScript()))
  validateCatalogDestination({ database: report.database, host: TARGET_HOST, expectedHost: process.env.ATLAS_EXPECTED_HOST })
  console.log(formatCatalogReport(report))
  if (report.comparison.incompatible.length) throw new Error('Índice existente incompatível; nenhum índice foi removido ou substituído.')
  if (report.duplicates.some((item) => item.duplicateCount > 0)) throw new Error('Duplicidades impedem a criação de índices únicos; nenhum índice foi alterado.')
  validateApprovedCatalogPlan(report.comparison, report.collections)
  if (!options.apply) return report.comparison.missing.length ? 2 : 0
  if (!report.comparison.missing.length) return 0
  const latest = inspectReport(runMongoScript(readScript()))
  if (latest.comparison.incompatible.length || latest.duplicates.some((item) => item.duplicateCount > 0)) {
    throw new Error('O estado do Atlas mudou antes da escrita; nenhum índice foi alterado.')
  }
  validateApprovedCatalogPlan(latest.comparison, latest.collections)
  const created = runMongoScript(buildCatalogCreateScript(latest.comparison.missing))
  console.log(`Collections criadas: ${created.createdCollections.join(', ') || 'nenhuma'}`)
  console.log(`Índices criados: ${created.createdIndexes.join(', ') || 'nenhum'}`)
  report = inspectReport(runMongoScript(readScript()))
  if (report.comparison.missing.length || report.comparison.incompatible.length) throw new Error('Verificação pós-aplicação não confirmou os índices esperados.')
  console.log('Verificação pós-aplicação: todos os índices estão compatíveis.')
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { process.exitCode = main() } catch (error) {
    console.error(error instanceof Error ? error.message : 'Falha operacional não identificada.')
    process.exitCode = 1
  }
}
