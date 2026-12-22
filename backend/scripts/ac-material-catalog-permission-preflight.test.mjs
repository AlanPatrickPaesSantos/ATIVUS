import { describe, expect, it } from 'vitest'

import {
  EXIT_CODES,
  buildPermissionMongoInvocation,
  buildPermissionMongoScript,
  classifyPermissionError,
  validatePermissionDestination,
} from './ac-material-catalog-permission-preflight.mjs'

describe('preflight de permissões do catálogo AC', () => {
  it('valida exatamente host e banco esperados', () => {
    expect(() => validatePermissionDestination({ host: 'cluster.invalid', database: 'ativus', expectedHost: 'clusterativus.cb3khno.mongodb.net' }))
      .toThrow('Host')
    expect(() => validatePermissionDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'outro', expectedHost: 'clusterativus.cb3khno.mongodb.net' }))
      .toThrow('Banco')
    expect(() => validatePermissionDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'ativus', expectedHost: undefined }))
      .toThrow('ATLAS_EXPECTED_HOST')
    expect(() => validatePermissionDestination({ host: 'clusterativus.cb3khno.mongodb.net', database: 'ativus', expectedHost: 'clusterativus.cb3khno.mongodb.net' }))
      .not.toThrow()
  })

  it('classifica falhas sem reproduzir mensagens ou credenciais', () => {
    expect(classifyPermissionError({ name: 'MongoServerError', code: 18 })).toBe('authentication')
    expect(classifyPermissionError({ name: 'MongoServerError', code: 13 })).toBe('read_permission')
    expect(classifyPermissionError({ name: 'MongoNetworkError' })).toBe('connectivity')
    expect(classifyPermissionError({ name: 'MongoParseError' })).toBe('configuration')
  })

  it('mantém a URI somente no ambiente do processo filho', () => {
    const invocation = buildPermissionMongoInvocation('print("ok")', {
      MONGODB_URI: 'mongodb+srv://secret.example/ativus',
    })
    expect(invocation.args).not.toContain('mongodb+srv://secret.example/ativus')
    expect(invocation.options.env.MONGODB_URI).toBe('mongodb+srv://secret.example/ativus')
    expect(invocation.options.shell).toBe(false)
  })

  it('define códigos distintos para configuração, autenticação, leitura e conectividade', () => {
    expect(new Set(Object.values(EXIT_CODES)).size).toBe(Object.values(EXIT_CODES).length)
    expect(EXIT_CODES.configuration).not.toBe(EXIT_CODES.authentication)
    expect(EXIT_CODES.authentication).not.toBe(EXIT_CODES.read_permission)
    expect(EXIT_CODES.read_permission).not.toBe(EXIT_CODES.connectivity)
  })

  it('consulta cada catálogo com findOne projetando somente _id e relata status explícito', () => {
    const script = buildPermissionMongoScript()
    expect(script).toContain("for (const name of ['equipmenttypes', 'equipmentcatalogitems'])")
    expect(script).toContain("target.getCollection(name).findOne({}, { _id: 1 })")
    expect(script).toContain("status: 'documents_present'")
    expect(script).toContain("status: 'empty_or_missing'")
    expect(script).toContain('readAuthorized: true')
    expect(script).not.toContain('foundDocument')
    expect(script).not.toMatch(/getCollectionNames|getIndexes|countDocuments|listCollections|listIndexes/)
    expect(script).not.toMatch(/createCollection|createIndex|insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|startSession|withTransaction/)
  })

  it('não inclui documentos, ids ou credenciais no relatório produzido', () => {
    const script = buildPermissionMongoScript()
    expect(script).not.toMatch(/JSON\.stringify\(result|document:|_id:\s*result|MONGODB_URI\s*:/)
    expect(script).toContain('connectionAuthenticated: true')
    expect(script).toContain('databaseValidated: database ===')
  })

  it('fecha a conexão em finally após sucesso ou falha', () => {
    const script = buildPermissionMongoScript()
    expect(script).toMatch(/finally\s*\{[\s\S]*?target\.getMongo\(\)\.close\(\)/)
  })

  it('distingue leitura autorizada com documentos, vazia/inexistente e leitura negada', () => {
    const script = buildPermissionMongoScript()
    expect(script).toContain("existence: 'known'")
    expect(script).toContain("existence: 'unknown'")
    expect(script).toContain("collections[name] = { readAuthorized: false, status: 'read_denied', category: category(error) }")
    expect(script).toContain('category: category(error)')
  })
})
