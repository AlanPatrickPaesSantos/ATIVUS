import { describe, expect, it } from 'vitest'

import {
  EXPECTED_CATALOG_INDEXES,
  TARGET_HOST,
  classifyCatalogIndexes,
  duplicateGroupsFor,
  validateApprovedCatalogPlan,
  validateCatalogApplyArguments,
  validateCatalogDestination,
} from './ac-material-catalog-index-safety.mjs'
import { buildCatalogCreateScript, buildCatalogMongoInvocation, describeMongoUri, normalizeMongoUri, sanitizeMongoErrorMessage, sanitizedError } from './ensure-ac-material-catalog-indexes.mjs'

describe('índices do catálogo de materiais AC', () => {
  it('declara unicidade e filtro parcial exatamente como os schemas', () => {
    expect(EXPECTED_CATALOG_INDEXES).toEqual(expect.arrayContaining([
      expect.objectContaining({
        collection: 'equipmenttypes',
        name: 'normalizedName_1',
        key: { normalizedName: 1 },
        options: { unique: true, partialFilterExpression: { normalizedName: { $type: 'string' } } },
      }),
      expect.objectContaining({
        collection: 'equipmentcatalogitems',
        name: 'kind_1_scopeKey_1',
        key: { kind: 1, scopeKey: 1 },
        options: { unique: true },
      }),
      expect.objectContaining({
        collection: 'equipmentcatalogitems',
        name: 'kind_1_normalizedName_1',
        key: { kind: 1, normalizedName: 1 },
        options: {},
      }),
    ]))
  })

  it('classifica índices exatos, ausentes e incompatíveis sem aceitar outra definição', () => {
    const expected = EXPECTED_CATALOG_INDEXES
    const result = classifyCatalogIndexes(expected, [
      { name: 'normalizedName_1', key: { normalizedName: 1 }, unique: true, partialFilterExpression: { normalizedName: { $type: 'string' } } },
      { name: 'kind_1_scopeKey_1', key: { kind: 1, scopeKey: 1 }, unique: false },
    ])

    expect(result.present.map(({ expected: item }) => item.name)).toEqual(['normalizedName_1'])
    expect(result.incompatible.map(({ expected: item }) => item.name)).toEqual(['kind_1_scopeKey_1'])
    expect(result.missing.map((item) => item.name)).toEqual(['name_1', 'active_1_name_1', 'kind_1_normalizedName_1'])
  })

  it('trata nome existente com chave diferente como incompatibilidade', () => {
    const expected = EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'kind_1_scopeKey_1')
    const result = classifyCatalogIndexes([expected], [{ name: 'kind_1_scopeKey_1', key: { kind: 1, normalizedName: 1 } }])
    expect(result.incompatible).toHaveLength(1)
    expect(result.missing).toHaveLength(0)
  })

  it('encontra duplicidades somente no escopo que cada índice único protege', () => {
    const groups = duplicateGroupsFor(EXPECTED_CATALOG_INDEXES, {
      normalizedName: [{ _id: 'a', count: 2 }],
      kindScopeKey: [{ _id: { kind: 'model', scopeKey: 'brand:radio' }, count: 2 }],
    })

    expect(groups).toHaveLength(3)
    expect(groups).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'name_1', duplicateCount: 0 }),
      expect.objectContaining({ name: 'normalizedName_1', duplicateCount: 1 }),
      expect.objectContaining({ name: 'kind_1_scopeKey_1', duplicateCount: 1 }),
    ]))
  })

  it('exige confirmações explícitas somente no modo de aplicação', () => {
    expect(() => validateCatalogApplyArguments({ apply: true, backupConfirmed: false, restoreTested: true, environmentConfirmed: true }))
      .toThrow('backup-confirmed')
    expect(() => validateCatalogApplyArguments({ apply: true, backupConfirmed: true, restoreTested: false, environmentConfirmed: true }))
      .toThrow('restore-tested')
    expect(() => validateCatalogApplyArguments({ apply: true, backupConfirmed: true, restoreTested: true, environmentConfirmed: false }))
      .toThrow('confirm-environment')
    expect(() => validateCatalogApplyArguments({ apply: false, backupConfirmed: false, restoreTested: false, environmentConfirmed: false }))
      .not.toThrow()
  })

  it('não coloca a URI nos argumentos do mongosh', () => {
    const invocation = buildCatalogMongoInvocation('print("ok")', { MONGODB_URI: 'mongodb+srv://secret.example/ativus' })
    expect(invocation.args).not.toContain('mongodb+srv://secret.example/ativus')
    expect(invocation.args.slice(0, 2)).toEqual(['--nodb', '--quiet'])
    expect(invocation.options.shell).toBe(false)
  })

  it('remove whitespace externo sem alterar escapes percent-encoded das credenciais', () => {
    const uri = '  mongodb+srv://usuario%40exemplo:senha%23segura@cluster.example/ativus  '
    expect(normalizeMongoUri(uri)).toBe(uri.trim())
    expect(buildCatalogMongoInvocation('print("ok")', { MONGODB_URI: uri }).options.env.MONGODB_URI).toBe(uri.trim())
  })

  it('rejeita aspas externas e escapes percentuais inválidos', () => {
    expect(() => normalizeMongoUri('"mongodb+srv://cluster.example/ativus"')).toThrow('aspas externas')
    expect(() => normalizeMongoUri('mongodb+srv://usuario%ZZ:senha@cluster.example/ativus')).toThrow('escape percentual')
    expect(() => normalizeMongoUri('mongodb+srv://usuario:senha@cluster.example/ativus?appName=AT%ZZ'))
      .toThrow('escape percentual')
  })

  it('rejeita caracteres reservados não codificados que o URL do Node aceita', () => {
    const uri = 'mongodb+srv://usuario:senha:com-dois-pontos@cluster.example/ativus'
    expect(() => new URL(uri)).not.toThrow()
    expect(() => normalizeMongoUri(uri)).toThrow('parser de connection string')
    expect(describeMongoUri(uri)).toMatchObject({ urlAccepted: true, driverParser: 'mongo-parse-error' })
  })

  it('diagnostica apenas metadados seguros da URI', () => {
    const result = describeMongoUri(' \tmongodb+srv://usuario%40example:senha%23segura@cluster.example/ativus?retryWrites=true\n')
    expect(result).toMatchObject({
      protocol: 'mongodb+srv:',
      host: 'cluster.example',
      database: 'ativus',
      hasUsername: true,
      hasPassword: true,
      parameters: ['retryWrites'],
      urlAccepted: true,
      leadingWhitespace: true,
      trailingWhitespace: true,
      invalidPercentEscape: false,
      driverParser: 'accepted',
    })
    expect(JSON.stringify(result)).not.toContain('senha')
    expect(JSON.stringify(result)).not.toContain('usuario')
  })

  it('exige host e banco exatos antes da inspeção ou aplicação', () => {
    expect(() => validateCatalogDestination({ host: 'cluster.invalid', database: 'ativus', expectedHost: TARGET_HOST }))
      .toThrow('Host do destino divergente')
    expect(() => validateCatalogDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'outro', expectedHost: 'clusterativus.cb3khno.mongodb.net' }))
      .toThrow('Banco de destino inválido')
    expect(() => validateCatalogDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'ativus', expectedHost: undefined }))
      .toThrow('Host esperado inválido')
    expect(() => validateCatalogDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'ativus', expectedHost: 'clusterativus.cb3khno.mongodb.net' }))
      .not.toThrow()
  })

  it('bloqueia índices ausentes fora dos três nomes aprovados', () => {
    expect(() => validateApprovedCatalogPlan({
      missing: [{ name: 'name_1', collection: 'equipmenttypes' }],
    }, { equipmenttypes: [] })).toThrow('fora do plano aprovado')
    expect(() => validateApprovedCatalogPlan({
      missing: [{ name: 'normalizedName_1', collection: 'equipmenttypes' }],
    }, { equipmenttypes: null })).toThrow('equipmenttypes: coleção ausente')
    expect(() => validateApprovedCatalogPlan({
      missing: [{ name: 'normalizedName_1', collection: 'equipmenttypes' }],
    }, { equipmenttypes: [] })).not.toThrow()
  })

  it('gera script limitado à collection e aos índices do catálogo', () => {
    const script = buildCatalogCreateScript([
      { collection: 'equipmentcatalogitems', name: 'kind_1_scopeKey_1', key: { kind: 1, scopeKey: 1 }, options: { unique: true } },
    ])
    expect(script).toContain('equipmentcatalogitems')
    expect(script).toContain('kind_1_scopeKey_1')
    expect(script).not.toContain('equipment.update')
    expect(script).not.toContain('dropIndex')
    expect(script).toContain('equipmenttypes')
    expect(script).toContain('createdCollections')
    expect(script).toContain('createdIndexes')
    expect(script).toContain('errorCategory')
    expect(script).toContain('errorPhase')
    expect(script).toContain('errorCode')
    expect(script).toContain('errorMessage')
  })

  function executeCreateScript(missing, existingCollections) {
    const calls = []
    const printed = []
    const target = {
      getName: () => 'ativus',
      getCollectionNames: () => [...existingCollections],
      createCollection: (name) => { calls.push({ operation: 'createCollection', name }); existingCollections.push(name) },
      getCollection: (name) => ({
        createIndex: (key, options) => { calls.push({ operation: 'createIndex', name: options.name, collection: name, key, options }) },
      }),
    }
    const quit = (code) => { throw new Error(`quit:${code}`) }
    const print = (value) => printed.push(JSON.parse(value))
    const script = buildCatalogCreateScript(missing)
    try {
      new Function('connect', 'print', 'quit', script)(() => target, print, quit)
    } catch (error) {
      calls.error = error.message
    }
    return { calls, printed }
  }

  it('aceita equipmenttypes existente e cria os três índices sem criá-la', () => {
    const result = executeCreateScript([
      EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'normalizedName_1'),
      EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'kind_1_scopeKey_1'),
      EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'kind_1_normalizedName_1'),
    ], ['equipmenttypes'])
    expect(result.calls.filter((call) => call.operation === 'createCollection')).toEqual([
      { operation: 'createCollection', name: 'equipmentcatalogitems' },
    ])
    expect(result.calls.filter((call) => call.operation === 'createIndex').map((call) => call.name))
      .toEqual(['normalizedName_1', 'kind_1_scopeKey_1', 'kind_1_normalizedName_1'])
  })

  it('bloqueia equipmenttypes ausente sem criá-la', () => {
    const result = executeCreateScript([
      EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'normalizedName_1'),
    ], [])
    expect(result.calls).toEqual(expect.objectContaining({ error: 'quit:42' }))
    expect(result.calls.filter((call) => call.operation === 'createCollection')).toEqual([])
    expect(result.calls.filter((call) => call.operation === 'createIndex')).toEqual([])
  })

  it('cria equipmentcatalogitems somente quando ausente', () => {
    const missing = [EXPECTED_CATALOG_INDEXES.find((index) => index.name === 'kind_1_scopeKey_1')]
    const absent = executeCreateScript(missing, ['equipmenttypes'])
    expect(absent.calls.filter((call) => call.operation === 'createCollection')).toEqual([
      { operation: 'createCollection', name: 'equipmentcatalogitems' },
    ])

    const existing = executeCreateScript(missing, ['equipmenttypes', 'equipmentcatalogitems'])
    expect(existing.calls.filter((call) => call.operation === 'createCollection')).toEqual([])
  })

  it('rejeita qualquer collection fora do escopo e não adiciona operações de documentos', () => {
    const result = executeCreateScript([{ collection: 'equipment', name: 'unexpected_1', key: { x: 1 }, options: {} }], ['equipmenttypes'])
    expect(result.calls).toEqual(expect.objectContaining({ error: 'quit:42' }))
    expect(result.calls.filter((call) => call.operation === 'createCollection')).toEqual([])
    expect(result.calls.filter((call) => call.operation === 'createIndex')).toEqual([])
    expect(buildCatalogCreateScript([])).not.toMatch(/\.update|\.insert|\.delete|drop|migrate/i)
  })

  it('preserva fase, código e mensagem sanitizada de falha MongoDB', () => {
    const output = JSON.stringify({
      createdCollections: [],
      createdIndexes: [],
      errorPhase: 'createCollection',
      errorCategory: 'MongoServerError',
      errorName: 'MongoServerError',
      errorCode: 13,
      errorMessage: 'not authorized; password=supersecret mongodb+srv://user:pass@host/ativus',
    })
    const result = sanitizedError(output)
    expect(result).toContain('"errorPhase":"createCollection"')
    expect(result).toContain('"errorCode":13')
    expect(result).toContain('not authorized')
    expect(result).not.toContain('supersecret')
    expect(result).not.toContain('mongodb+srv://')
    expect(result).not.toContain('user:pass')
  })

  it('gera JavaScript sintaticamente válido com regexes preservados', () => {
    const script = buildCatalogCreateScript([
      { collection: 'equipmentcatalogitems', name: 'kind_1_scopeKey_1', key: { kind: 1, scopeKey: 1 }, options: { unique: true } },
    ])
    expect(() => new Function(script)).not.toThrow()
    expect(script).toContain('mongodb(?:\\+srv)?')
    expect(script).toContain('[^\\s')
    expect(script).toContain('errorMessage: sanitizeMongoErrorMessage')
  })

  it('sanitiza mongodb://, mongodb+srv://, senha e token sem esconder código/mensagem', () => {
    const message = 'code=13 password=secret token=abc mongodb://user:pass@host/db mongodb+srv://user:pass@host/db not authorized'
    const result = sanitizeMongoErrorMessage(message)
    expect(result).toContain('code=13')
    expect(result).toContain('not authorized')
    expect(result).not.toContain('secret')
    expect(result).not.toContain('abc')
    expect(result).not.toContain('mongodb://user:pass')
    expect(result).not.toContain('mongodb+srv://user:pass')
  })

  it('é idempotente quando a segunda inspeção já encontra todos os índices', () => {
    const actual = EXPECTED_CATALOG_INDEXES.map((index) => ({ name: index.name, key: index.key, ...index.options }))
    const comparison = classifyCatalogIndexes(EXPECTED_CATALOG_INDEXES, actual)
    expect(comparison.missing).toHaveLength(0)
    expect(comparison.incompatible).toHaveLength(0)
  })

  it('mantém o plano restrito mesmo quando o estado muda entre as inspeções', () => {
    expect(() => validateApprovedCatalogPlan({
      missing: [{ name: 'unexpected_1', collection: 'equipmentcatalogitems' }],
    }, { equipmenttypes: [], equipmentcatalogitems: null })).toThrow('fora do plano aprovado')
  })
})
