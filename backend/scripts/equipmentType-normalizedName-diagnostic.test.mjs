import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import mongoose from 'mongoose'

import { analyzeEquipmentTypeNormalization, readEquipmentTypeDocuments } from './equipmentType-normalizedName-migration.mjs'

describe('diagnóstico normalizedName EquipmentType (dados controlados)', () => {
  let replset
  let uri

  beforeAll(async () => {
    replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
    uri = replset.getUri()
    await mongoose.connect(uri)
    await mongoose.connection.db.collection('equipmenttypes').insertMany([
      { name: 'Rádio portátil', description: 'histórico', active: true }, // ausente
      { name: 'Tablet', normalizedName: 'tablet', description: 'ok', active: true }, // correto
      { name: 'Câmera', normalizedName: 'ERRADO', description: 'divergente', active: true }, // divergente
      { name: 'Drone', description: 'histórico 1', active: true }, // ausente + colisão projetada
      { name: ' DRONE ', description: 'histórico 2', active: true }, // ausente + colisão projetada
    ])
    await mongoose.disconnect()
  })

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
    await replset.stop()
  })

  it('produz contagens exatas de ausentes, divergentes e colisões projetadas', async () => {
    await mongoose.connect(uri)
    const docs = await readEquipmentTypeDocuments(mongoose.connection.db.collection('equipmenttypes'))
    await mongoose.disconnect()

    const analysis = analyzeEquipmentTypeNormalization(docs)

    expect(analysis.total).toBe(5)
    expect(analysis.withoutNormalizedName).toBe(3)
    expect(analysis.withNormalizedName).toBe(2)
    expect(analysis.correct).toBe(1)
    expect(analysis.divergent).toBe(1)
    expect(analysis.invalidNames).toHaveLength(0)
    expect(analysis.collisions).toHaveLength(1)
    expect(analysis.collisions[0].normalizedName).toBe('drone')
    expect(analysis.collisions[0].count).toBe(2)
    expect(analysis.collisions[0].documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Drone', status: 'missing' }),
        expect.objectContaining({ name: ' DRONE ', status: 'missing' }),
      ]),
    )
    expect(analysis.updates).toHaveLength(4)
  })
})
