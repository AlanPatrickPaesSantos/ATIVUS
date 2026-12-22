export const TARGET_DATABASE = 'ativus'
export const TARGET_HOST = 'clusterativus.cb3khno.mongodb.net'
export const APPROVED_MISSING_INDEX_NAMES = new Set([
  'normalizedName_1',
  'kind_1_scopeKey_1',
  'kind_1_normalizedName_1',
])

export const EXPECTED_CATALOG_INDEXES = [
  {
    collection: 'equipmenttypes',
    name: 'name_1',
    key: { name: 1 },
    options: { unique: true },
    duplicateSource: 'name',
  },
  {
    collection: 'equipmenttypes',
    name: 'active_1_name_1',
    key: { active: 1, name: 1 },
    options: {},
  },
  {
    collection: 'equipmenttypes',
    name: 'normalizedName_1',
    key: { normalizedName: 1 },
    options: {
      unique: true,
      partialFilterExpression: { normalizedName: { $type: 'string' } },
    },
    duplicateSource: 'normalizedName',
  },
  {
    collection: 'equipmentcatalogitems',
    name: 'kind_1_scopeKey_1',
    key: { kind: 1, scopeKey: 1 },
    options: { unique: true },
    duplicateSource: 'kindScopeKey',
  },
  {
    collection: 'equipmentcatalogitems',
    name: 'kind_1_normalizedName_1',
    key: { kind: 1, normalizedName: 1 },
    options: {},
  },
]

function comparableOptions(index) {
  return {
    unique: index.unique ?? index.options?.unique ?? false,
    sparse: index.sparse ?? index.options?.sparse ?? false,
    expireAfterSeconds: index.expireAfterSeconds ?? index.options?.expireAfterSeconds ?? null,
    partialFilterExpression: index.partialFilterExpression ?? index.options?.partialFilterExpression ?? null,
    collation: index.collation ?? index.options?.collation ?? null,
    hidden: index.hidden ?? index.options?.hidden ?? false,
  }
}

export function normalizeCatalogIndex(index) {
  return {
    name: index.name,
    key: Object.entries(index.key ?? {}),
    options: comparableOptions(index),
  }
}

function sameKey(left, right) {
  return JSON.stringify(Object.entries(left.key ?? {})) === JSON.stringify(Object.entries(right.key ?? {}))
}

function sameDefinition(left, right) {
  return JSON.stringify(normalizeCatalogIndex(left)) === JSON.stringify(normalizeCatalogIndex(right))
}

export function classifyCatalogIndexes(expected, actual) {
  const present = []
  const missing = []
  const incompatible = []

  for (const expectedIndex of expected) {
    const sameKeyIndexes = actual.filter((actualIndex) => sameKey(expectedIndex, actualIndex))
    const sameNameIndex = actual.find((actualIndex) => actualIndex.name === expectedIndex.name)
    const exact = sameKeyIndexes.find((actualIndex) => sameDefinition(expectedIndex, actualIndex))
    if (exact) present.push({ expected: expectedIndex, actual: exact })
    else if (sameKeyIndexes.length > 0) incompatible.push({ expected: expectedIndex, actual: sameKeyIndexes[0] })
    else if (sameNameIndex) incompatible.push({ expected: expectedIndex, actual: sameNameIndex })
    else missing.push(expectedIndex)
  }

  return { present, missing, incompatible }
}

export function duplicateGroupsFor(expected, duplicateCounts) {
  return expected
    .filter((index) => index.options.unique === true)
    .map((index) => ({
      ...index,
      duplicateCount: (duplicateCounts[index.duplicateSource] ?? []).length,
    }))
}

export function validateCatalogApplyArguments({ apply, backupConfirmed, restoreTested, environmentConfirmed }) {
  if (!apply) return
  if (!backupConfirmed) throw new Error('--apply-indexes exige --backup-confirmed.')
  if (!restoreTested) throw new Error('--apply-indexes exige --restore-tested.')
  if (!environmentConfirmed) throw new Error('--apply-indexes exige --confirm-environment.')
}

export function validateCatalogDestination({ database, host, expectedHost }) {
  if (!expectedHost || expectedHost !== TARGET_HOST) {
    throw new Error(`Host esperado inválido: use ${TARGET_HOST}.`)
  }
  if (host !== TARGET_HOST) throw new Error('Host do destino divergente; operação interrompida.')
  if (database !== TARGET_DATABASE) throw new Error(`Banco de destino inválido: esperado ${TARGET_DATABASE}; operação interrompida.`)
}

export function validateApprovedCatalogPlan(comparison, collections) {
  const unexpectedMissing = comparison.missing.filter((index) => !APPROVED_MISSING_INDEX_NAMES.has(index.name))
  if (unexpectedMissing.length > 0) {
    throw new Error(`Índices ausentes fora do plano aprovado: ${unexpectedMissing.map((index) => index.name).join(', ')}.`)
  }
  if (collections.equipmenttypes === null && comparison.missing.some((index) => index.collection === 'equipmenttypes')) {
    throw new Error('equipmenttypes: coleção ausente; não será criada automaticamente.')
  }
}
