import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import mongoose from 'mongoose'

import {
  analyzeEquipmentTypeNormalization,
  configureMigrationMongoose,
  normalizeEquipmentTypeName,
  parseMigrationArgs,
  runEquipmentTypeNormalizedNameMigration,
} from './equipmentType-normalizedName-migration.mjs'

const COLLECTION = 'equipmenttypes'

describe('equipmentType normalizedName migration (funcional)', () => {
  let replset
  let uri

  beforeAll(async () => {
    replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
    uri = replset.getUri()
  })

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
    await replset.stop()
  })

  beforeEach(async () => {
    if (mongoose.connection.readyState === 0) await mongoose.connect(uri)
    const db = mongoose.connection.db
    const collections = await db.listCollections({ name: COLLECTION }).toArray()
    if (collections.length > 0) await db.collection(COLLECTION).drop()
    await mongoose.disconnect()
  })

  async function seed(docs) {
    await mongoose.connect(uri)
    const db = mongoose.connection.db
    if (docs.length > 0) await db.collection(COLLECTION).insertMany(docs)
    await mongoose.disconnect()
  }

  async function readAll() {
    await mongoose.connect(uri)
    const docs = await mongoose.connection.db.collection(COLLECTION).find({}).toArray()
    await mongoose.disconnect()
    return docs
  }

  async function listIndexes() {
    await mongoose.connect(uri)
    const db = mongoose.connection.db
    const exists = await db.listCollections({ name: COLLECTION }).toArray()
    const indexes = exists.length > 0 ? await db.collection(COLLECTION).indexes() : []
    await mongoose.disconnect()
    return indexes
  }

  it('parseia argumentos: padrão e --dry-run são leitura; --apply é escrita; inválidos rejeitados', () => {
    expect(parseMigrationArgs([])).toEqual({ mode: 'dry-run' })
    expect(parseMigrationArgs(['--dry-run'])).toEqual({ mode: 'dry-run' })
    expect(parseMigrationArgs(['-n'])).toEqual({ mode: 'dry-run' })
    expect(parseMigrationArgs(['--apply'])).toEqual({ mode: 'apply' })
    expect(() => parseMigrationArgs(['--dry-run', '--apply'])).toThrow(/mutuamente exclusivos/)
    expect(() => parseMigrationArgs(['--force'])).toThrow(/Argumentos inválidos/)
  })

  it('usa a mesma regra de normalização da aplicação', () => {
    expect(normalizeEquipmentTypeName(' Rádio  portátil ')).toBe('rádio portátil')
    expect(normalizeEquipmentTypeName('Tablet')).toBe('tablet')
  })

  it('desativa autoIndex e autoCreate antes de conectar (sem importar modelo)', () => {
    const calls = []
    const fake = { set: (k, v) => calls.push([k, v]) }
    configureMigrationMongoose(fake)
    expect(calls).toEqual([['autoIndex', false], ['autoCreate', false]])
  })

  it('dry-run não escreve: preenche ausentes/divergentes apenas no relatório', async () => {
    await seed([
      { name: 'Rádio portátil', description: 'desc', active: true }, // sem normalizedName
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: true }, // correto
      { name: 'Câmera', normalizedName: 'errado', description: 'x', active: false }, // divergente
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('dry-run')
    expect(result.applied).toBe(0)
    expect(result.before.total).toBe(3)
    expect(result.before.withoutNormalizedName).toBe(1)
    expect(result.before.divergent).toBe(1)
    expect(result.before.correct).toBe(1)
    expect(result.before.collisionGroups).toBe(0)
    expect(result.plannedUpdates).toHaveLength(2)

    const docs = await readAll()
    const radio = docs.find((d) => d.name === 'Rádio portátil')
    const camera = docs.find((d) => d.name === 'Câmera')
    expect(radio.normalizedName).toBeUndefined()
    expect(camera.normalizedName).toBe('errado')
  })

  it('detecta colisão entre dois históricos sem normalizedName e não escreve', async () => {
    await seed([
      { name: 'Rádio portátil', description: 'a', active: true },
      { name: 'Rádio  portátil', description: 'b', active: true }, // normaliza igual
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })
    expect(result.ok).toBe(false)
    expect(result.collisions).toHaveLength(1)
    expect(result.collisions[0].normalizedName).toBe('rádio portátil')
    expect(result.collisions[0].documents).toHaveLength(2)
    expect(result.collisions[0].documents.map((d) => d.name).sort()).toEqual(['Rádio  portátil', 'Rádio portátil'])

    const docs = await readAll()
    expect(docs.every((d) => d.normalizedName === undefined)).toBe(true)
  })

  it('detecta colisão entre documento antigo (sem campo) e documento já normalizado', async () => {
    await seed([
      { name: 'Tablet', normalizedName: 'tablet', description: 'já normalizado', active: true },
      { name: ' TABLET ', description: 'histórico sem campo', active: true },
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })
    expect(result.ok).toBe(false)
    expect(result.collisions[0].normalizedName).toBe('tablet')
    const statuses = result.collisions[0].documents.map((d) => d.status).sort()
    expect(statuses).toEqual(['correct', 'missing'])

    const docs = await readAll()
    const historico = docs.find((d) => d.name === ' TABLET ')
    expect(historico.normalizedName).toBeUndefined()
  })

  it('--apply preenche apenas normalizedName e preserva demais campos (sem colisões)', async () => {
    await seed([
      { name: 'Rádio portátil', description: 'mantém', active: true },
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: false },
      { name: 'Câmera', normalizedName: 'ERRADO', description: 'corrigir', active: true },
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(result.ok).toBe(true)
    expect(result.applied).toBe(2) // missing + divergent
    expect(result.after.withoutNormalizedName).toBe(0)
    expect(result.after.divergent).toBe(0)
    expect(result.after.collisionGroups).toBe(0)

    const docs = (await readAll()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    expect(docs.map((d) => ({ name: d.name, normalizedName: d.normalizedName, description: d.description, active: d.active }))).toEqual([
      { name: 'Câmera', normalizedName: 'câmera', description: 'corrigir', active: true },
      { name: 'Rádio portátil', normalizedName: 'rádio portátil', description: 'mantém', active: true },
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: false },
    ])
  })

  it('reexecução é idempotente: não altera nada quando já está correto', async () => {
    await seed([
      { name: 'Rádio portátil', description: 'd', active: true },
    ])

    const first = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(first.ok).toBe(true)
    expect(first.applied).toBe(1)
    const afterFirst = await readAll()

    const second = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(second.ok).toBe(true)
    expect(second.applied).toBe(0)
    expect(second.before.pendingUpdates).toBe(0)
    const afterSecond = await readAll()

    expect(afterSecond).toEqual(afterFirst)
  })

  it('interrompe sem escrita quando há colisões (modo apply) e não aplica parcialmente', async () => {
    await seed([
      { name: 'Drone', normalizedName: 'drone', description: 'ok', active: true },
      { name: 'Rádio portátil', description: 'a', active: true },
      { name: 'Rádio  portátil', description: 'b', active: true },
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(result.ok).toBe(false)
    expect(result.applied).toBe(0)
    expect(result.error).toMatch(/Colisões/)

    const docs = await readAll()
    expect(docs.find((d) => d.name === 'Rádio portátil').normalizedName).toBeUndefined()
    expect(docs.find((d) => d.name === 'Rádio  portátil').normalizedName).toBeUndefined()
    expect(docs.find((d) => d.name === 'Drone').normalizedName).toBe('drone')
  })

  it('não cria índices nem coleções automaticamente', async () => {
    // coleção inexistente: dry-run não deve criar docs/índices
    const resultEmpty = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })
    expect(resultEmpty.ok).toBe(true)
    expect(resultEmpty.before.total).toBe(0)
    await mongoose.connect(uri)
    const exists = await mongoose.connection.db.listCollections({ name: COLLECTION }).toArray()
    expect(exists).toEqual([])
    await mongoose.disconnect()

    await seed([{ name: 'Tablet', description: 'x', active: true }])
    const beforeIndexes = await listIndexes()
    expect(beforeIndexes.map((i) => i.name).filter((n) => n !== '_id_')).toEqual([])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(result.ok).toBe(true)

    const afterIndexes = await listIndexes()
    const names = afterIndexes.map((i) => i.name)
    expect(names).not.toContain('normalizedName_1')
    expect(names.filter((n) => n !== '_id_')).toEqual([])
  })

  it('falha durante atualização não deixa persistência parcial (transação)', async () => {
    await seed([
      { name: 'Alpha', description: 'a', active: true },
      { name: 'Beta', description: 'b', active: true },
    ])

    let err
    try {
      await runEquipmentTypeNormalizedNameMigration({
        uri,
        mode: 'apply',
        _beforeApply: async ({ collection }) => {
          const original = collection.updateOne.bind(collection)
          let n = 0
          collection.updateOne = async (...args) => {
            n += 1
            if (n === 2) throw new Error('falha simulada')
            return original(...args)
          }
        },
      })
    } catch (e) {
      err = e
    }

    expect(err).toBeTruthy()
    expect(String(err.message || err)).toMatch(/falha simulada/)

    const docs = await readAll()
    const withNN = docs.filter((d) => typeof d.normalizedName === 'string')
    // Transação deve ter revertido a primeira escrita
    expect(withNN.length).toBe(0)
    expect(docs).toHaveLength(2)
    // demais campos preservados
    expect(docs.map((d) => ({ name: d.name, description: d.description, active: d.active })).sort((a,b)=>a.name.localeCompare(b.name))).toEqual([
      { name: 'Alpha', description: 'a', active: true },
      { name: 'Beta', description: 'b', active: true },
    ])
  })

  it('trata nomes vazios ou somente espaços como inválidos e interrompe sem escrita', async () => {
    const docs = [
      { name: '', description: 'vazio', active: true },
      { name: '   ', description: 'espaços', active: true },
      { name: ' \t \u00A0 ', description: 'unicode whitespace', active: true },
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: true },
    ]
    const analysis = analyzeEquipmentTypeNormalization(docs.map((d, i) => ({ _id: String(i), ...d })))
    expect(analysis.invalidNames).toHaveLength(3)
    expect(analysis.invalidNames.map((d) => d.name)).toEqual(['', '   ', ' \t \u00A0 '])
    expect(analysis.updates).toHaveLength(0)
    expect(analysis.collisions).toHaveLength(0)

    await seed([
      { name: '', description: 'vazio', active: true },
      { name: 'Rádio portátil', description: 'ok', active: true },
    ])

    for (const mode of ['dry-run', 'apply']) {
      const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode })
      expect(result.ok).toBe(false)
      expect(result.applied).toBe(0)
      expect(result.error).toMatch(/nome string válido/)
      expect(result.invalidNames).toHaveLength(1)

      const stored = await readAll()
      const radio = stored.find((d) => d.name === 'Rádio portátil')
      expect(radio.normalizedName).toBeUndefined()
    }
  })

  it('não reporta colisão entre nomes vazios, mas interrompe por nomes inválidos', async () => {
    await seed([
      { name: '', description: 'vazio 1', active: true },
      { name: '   ', description: 'vazio 2', active: true },
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: true },
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(result.ok).toBe(false)
    expect(result.applied).toBe(0)
    expect(result.collisions).toHaveLength(0)
    expect(result.invalidNames).toHaveLength(2)

    const stored = await readAll()
    expect(stored.find((d) => d.name === 'Tablet').normalizedName).toBe('tablet')
    expect(stored.find((d) => d.name === '').normalizedName).toBeUndefined()
    expect(stored.find((d) => d.name === '   ').normalizedName).toBeUndefined()
  })

  it('interrompe sem escrita quando há nomes vazios e também colisão entre nomes válidos', async () => {
    await seed([
      { name: '', description: 'vazio', active: true },
      { name: '   ', description: 'espaços', active: true },
      { name: 'Drone', description: 'a', active: true },
      { name: ' DRONE ', description: 'b', active: true },
      { name: 'Rádio portátil', description: 'ok', active: true },
    ])

    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'apply' })
    expect(result.ok).toBe(false)
    expect(result.applied).toBe(0)
    expect(result.invalidNames).toHaveLength(2)
    expect(result.collisions).toHaveLength(1)
    expect(result.collisions[0].normalizedName).toBe('drone')
    expect(result.collisions[0].count).toBe(2)

    const stored = await readAll()
    expect(stored.every((d) => d.normalizedName === undefined)).toBe(true)
  })

  it('reporta existência desconhecida quando não há documentos, sem exigir listCollections', async () => {
    const result = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })
    expect(result.ok).toBe(true)
    expect(result.before.total).toBe(0)
    expect(result.before.collectionExistence).toBe('unknown')
    expect(result.after.collectionExistence).toBe('unknown')

    await seed([{ name: 'Tablet', description: 'x', active: true }])
    const populated = await runEquipmentTypeNormalizedNameMigration({ uri, mode: 'dry-run' })
    expect(populated.before.collectionExistence).toBe('known')
    expect(populated.after.collectionExistence).toBe('known')
  })

  it('análise considera ausentes, corretos, divergentes e colisões no conjunto completo', () => {
    const docs = [
      { _id: '1', name: ' Tablet ', normalizedName: 'tablet' }, // correto
      { _id: '2', name: 'Rádio', normalizedName: 'ERRADO' }, // divergente
      { _id: '3', name: 'Drone' }, // ausente
      { _id: '4', name: 'DRONE' }, // colide com 3
    ]
    const analysis = analyzeEquipmentTypeNormalization(docs)
    expect(analysis.total).toBe(4)
    expect(analysis.correct).toBe(1)
    expect(analysis.divergent).toBe(1)
    expect(analysis.withoutNormalizedName).toBe(2)
    expect(analysis.collisions).toHaveLength(1)
    expect(analysis.collisions[0].normalizedName).toBe('drone')
    expect(analysis.collisions[0].count).toBe(2)
  })
})
