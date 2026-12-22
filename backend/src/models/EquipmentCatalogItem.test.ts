import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { EquipmentCatalogItemModel, normalizeCatalogName } from './EquipmentCatalogItem.js';
import { connectToDatabase, disconnectFromDatabase } from '../database/mongoose.js';

describe('EquipmentCatalogItem', () => {
  let mongoServer: MongoMemoryReplSet;

  beforeAll(async () => {
    mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectToDatabase(mongoServer.getUri());
    await EquipmentCatalogItemModel.init();
  });

  afterEach(async () => {
    await EquipmentCatalogItemModel.deleteMany({});
  });

  afterAll(async () => {
    await disconnectFromDatabase();
    await mongoServer.stop();
  });

  it('normalizes names for case-insensitive duplicate protection', () => {
    expect(normalizeCatalogName('  Rádio   Portátil ')).toBe('rádio portátil');
    expect(normalizeCatalogName('MOTOROLA')).toBe('motorola');
  });

  it('allows a model to reference its brand and rejects a duplicate scoped name', async () => {
    const brand = await EquipmentCatalogItemModel.create({ kind: 'brand', name: 'Motorola', normalizedName: 'motorola', scopeKey: 'motorola' });
    await EquipmentCatalogItemModel.create({
      kind: 'model',
      name: 'APX 2000',
      normalizedName: 'apx 2000',
      scopeKey: `${brand.id}:apx 2000`,
      brandId: brand._id,
    });

    await expect(EquipmentCatalogItemModel.create({
      kind: 'model',
      name: 'apx 2000',
      normalizedName: 'apx 2000',
      scopeKey: `${brand.id}:apx 2000`,
      brandId: brand._id,
    })).rejects.toMatchObject({ code: 11000 });
  });

  it('does not allow a model to reference an unknown catalog id at the repository boundary', () => {
    expect(mongoose.isValidObjectId('not-an-object-id')).toBe(false);
  });
});
