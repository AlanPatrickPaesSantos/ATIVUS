import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type SessionContext, type SessionService } from '../auth/sessionService.js';
import { createApp } from '../app.js';
import { connectToDatabase, disconnectFromDatabase } from '../database/mongoose.js';
import { AuditEventModel } from '../models/AuditEvent.js';
import { EquipmentCatalogItemModel } from '../models/EquipmentCatalogItem.js';
import { EquipmentModel } from '../models/Equipment.js';
import { EquipmentTypeModel } from '../models/EquipmentType.js';

const acContext: SessionContext = { userId: 'ac-1', name: 'Operador AC', registration: '300001', role: 'ac_operator', unit: null };
const ditelContext: SessionContext = { userId: 'ditel-1', name: 'Admin DITEL', registration: '200001', role: 'ditel_admin', unit: null };
const unitContext: SessionContext = { userId: 'unit-1', name: 'Usuário Unidade', registration: '100001', role: 'unit_user', unit: { id: 'unit-1', name: 'Unidade', acronym: 'UNI' } };

function appFor(context?: SessionContext): express.Express {
  const sessionService: SessionService = {
    async login() { throw new Error('unused'); },
    async getSessionContext() { return context; },
    async logout() {},
    async recordMissingSessionCookie() {},
  };
  return createApp({ sessionService });
}

describe('AC material catalog routes', () => {
  let mongoServer: MongoMemoryReplSet;

  beforeAll(async () => {
    mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectToDatabase(mongoServer.getUri());
    await Promise.all([AuditEventModel.init(), EquipmentModel.init(), EquipmentCatalogItemModel.init(), EquipmentTypeModel.init()]);
  });

  afterEach(async () => {
    await Promise.all(Object.values(mongoose.connection.collections).map((collection) => collection.deleteMany({})));
  });

  afterAll(async () => {
    await disconnectFromDatabase();
    await mongoServer.stop();
  });

  it('lists catalog options and includes historical equipment values', async () => {
    await EquipmentTypeModel.create({ name: 'Rádio portátil', normalizedName: 'rádio portátil' });
    await EquipmentModel.create({
      patrimony: 'RP-LEGACY', type: 'Tipo legado', model: 'Modelo legado', brand: 'Marca legada',
      situation: 'active', location: 'AC', unit: null, custody: { scope: 'AC', unit: null },
    });

    const response = await request(appFor(acContext)).get('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test');

    expect(response.status).toBe(200);
    expect(response.body.locations).toEqual(['Almoxarifado Central (AC)', 'Transferências']);
    expect(response.body.types).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Rádio portátil' }), expect.objectContaining({ name: 'Tipo legado', legacy: true })]));
    expect(response.body.brands).toContainEqual(expect.objectContaining({ name: 'Marca legada', legacy: true }));
    expect(response.body.models).toContainEqual(expect.objectContaining({ name: 'Modelo legado', legacy: true }));
  });

  it('allows AC to create a brand and a model associated with it, with audit', async () => {
    const brand = await request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'brand', name: 'Motorola' });
    expect(brand.status).toBe(201);

    const model = await request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'model', name: 'APX 2000', brandId: brand.body.id });
    expect(model.status).toBe(201);
    expect(model.body).toMatchObject({ kind: 'model', name: 'APX 2000', brandId: brand.body.id });
    expect(await AuditEventModel.countDocuments({ action: 'ac.material_catalog.create', result: 'success' })).toBe(2);
  });

  it('allows AC to create a type and rejects duplicate names and invalid brands', async () => {
    const type = await request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'type', name: 'Rádio portátil' });
    expect(type.status).toBe(201);

    const duplicate = await request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'type', name: ' rádio   PORTÁTIL ' });
    expect(duplicate.status).toBe(409);

    const invalidModel = await request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'model', name: 'APX', brandId: new mongoose.Types.ObjectId().toString() });
    expect(invalidModel.status).toBe(400);
  });

  it('allows only one concurrent case-insensitive brand creation', async () => {
    const responses = await Promise.all([
      request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'brand', name: 'Kenwood' }),
      request(appFor(acContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'brand', name: 'KENWOOD' }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('allows DITEL to list catalog options but blocks catalog creation', async () => {
    const list = await request(appFor(ditelContext)).get('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test');
    expect(list.status).toBe(200);

    const forbidden = await request(appFor(ditelContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'brand', name: 'Marca DITEL' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');
  });

  it('blocks unit users from listing or creating catalog options and rejects invalid locations for new materials', async () => {
    const forbiddenList = await request(appFor(unitContext)).get('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test');
    expect(forbiddenList.status).toBe(403);

    const forbiddenCreate = await request(appFor(unitContext)).post('/api/v1/ac/material-options').set('Cookie', 'sigat_session=test').send({ kind: 'brand', name: 'Marca' });
    expect(forbiddenCreate.status).toBe(403);

    const invalidMaterial = await request(appFor(acContext)).post('/api/v1/ac/materials').set('Cookie', 'sigat_session=test').send({
      patrimony: 'RP-INVALID-LOCATION', type: 'Rádio', model: 'APX', brand: 'Motorola', situation: 'active', location: 'AC',
    });
    expect(invalidMaterial.status).toBe(400);
  });
});
