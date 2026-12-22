import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'

import { configureAuditMongoose, validateAuditDestination } from './ac-material-catalog-audit-check.mjs'

const atlas = 'mongodb+srv://usuario%40example:senha%23segura@clusterativus.cb3khno.mongodb.net/ativus?retryWrites=true'

describe('auditoria do catálogo AC', () => {
  it('valida host e banco antes de qualquer conexão', () => {
    expect(() => validateAuditDestination(atlas, 'clusterativus.cb3khno.mongodb.net')).not.toThrow()
  })

  it.each([
    [atlas, undefined],
    [atlas, 'outro.cluster.mongodb.net'],
    ['mongodb+srv://usuario:senha@outro.cluster.mongodb.net/ativus', 'clusterativus.cb3khno.mongodb.net'],
    ['mongodb+srv://usuario:senha@clusterativus.cb3khno.mongodb.net/outro', 'clusterativus.cb3khno.mongodb.net'],
  ])('rejeita destino inseguro %s (%s)', (uri, expectedHost) => {
    expect(() => validateAuditDestination(uri, expectedHost)).toThrow()
  })

  it('não reproduz credenciais nas mensagens de rejeição', () => {
    try {
      validateAuditDestination('mongodb+srv://usuario:senha_secreta%ZZ@clusterativus.cb3khno.mongodb.net/ativus', 'clusterativus.cb3khno.mongodb.net')
      expect.unreachable('destino deveria ser rejeitado')
    } catch (error) {
      expect(String(error?.message ?? error)).not.toContain('senha_secreta')
      expect(String(error?.message ?? error)).not.toContain('mongodb+srv://')
    }
  })

  it('desativa autoIndex e autoCreate antes de conectar e compilar o modelo', async () => {
    const source = await readFile(new URL('./ac-material-catalog-audit-check.mjs', import.meta.url), 'utf8')
    const configureIndex = source.indexOf('configureAuditMongoose()')

    expect(configureIndex).toBeGreaterThan(-1)
    expect(configureIndex).toBeLessThan(source.indexOf('mongoose.connect('))
    expect(configureIndex).toBeLessThan(source.indexOf('new mongoose.Schema('))
    expect(configureIndex).toBeLessThan(source.indexOf('mongoose.model('))

    const target = { set: vi.fn() }
    configureAuditMongoose(target)
    expect(target.set).toHaveBeenNthCalledWith(1, 'autoIndex', false)
    expect(target.set).toHaveBeenNthCalledWith(2, 'autoCreate', false)
  })

  it('mantém a consulta exclusivamente de leitura', async () => {
    const source = await readFile(new URL('./ac-material-catalog-audit-check.mjs', import.meta.url), 'utf8')

    expect(source).toContain('.find(')
    expect(source).toContain('.select(')
    expect(source).toContain('.lean()')
    expect(source).not.toMatch(/\.(save|create|insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|bulkWrite|createCollection|createIndex)\s*\(/)
  })
})
