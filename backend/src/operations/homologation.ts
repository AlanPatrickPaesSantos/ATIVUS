import mongoose, { type Model } from 'mongoose';

import { connectToDatabase, disconnectFromDatabase } from '../database/mongoose.js';
import { readDatabaseReadiness } from '../database/mongoose.js';
import { runInTransaction } from '../database/transaction.js';
import { AuditEventModel } from '../models/AuditEvent.js';
import { CallModel } from '../models/Call.js';
import { AcTransferModel } from '../models/AcTransfer.js';
import { EquipmentModel } from '../models/Equipment.js';
import { EquipmentTypeModel } from '../models/EquipmentType.js';
import { MissionModel } from '../models/Mission.js';
import { hashPassword } from '../models/passwordHash.js';
import { LoginRateLimitCounterModel } from '../models/LoginRateLimitCounter.js';
import { MovementModel } from '../models/Movement.js';
import { SessionModel } from '../models/Session.js';
import { UnitModel } from '../models/Unit.js';
import { UserModel } from '../models/User.js';
import { EquipmentCatalogItemModel } from '../models/EquipmentCatalogItem.js';

export type HomologationTarget = 'local' | 'atlas';

const ATLAS_HOMOLOGATION_HOST = 'clusterativus.cb3khno.mongodb.net';

export interface HomologationIndexEntry {
  model: string;
  missing: string[];
}

export interface HomologationReport {
  databaseName: string | null;
  indexesReady: boolean;
  missingIndexes: HomologationIndexEntry[];
  mongo: 'up' | 'down';
  ready: boolean;
  seeded: boolean;
  transactionSupport: 'supported' | 'unsupported';
}

export interface BootstrapHomologationOptions {
  seedNonProd?: boolean;
}

interface HelloResponse {
  msg?: string;
  setName?: string;
}

interface IndexedModel {
  model: Model<any>;
  name: string;
}

const INDEXED_MODELS: IndexedModel[] = [
  { model: AuditEventModel, name: 'AuditEvent' },
  { model: AcTransferModel, name: 'AcTransfer' },
  { model: CallModel, name: 'Call' },
  { model: EquipmentModel, name: 'Equipment' },
  { model: EquipmentCatalogItemModel, name: 'EquipmentCatalogItem' },
  { model: EquipmentTypeModel, name: 'EquipmentType' },
  { model: MissionModel, name: 'Mission' },
  { model: LoginRateLimitCounterModel, name: 'LoginRateLimitCounter' },
  { model: MovementModel, name: 'Movement' },
  { model: SessionModel, name: 'Session' },
  { model: UnitModel, name: 'Unit' },
  { model: UserModel, name: 'User' },
];

function normalizeIndexOptions(options: Record<string, unknown>) {
  return {
    expireAfterSeconds: options.expireAfterSeconds ?? null,
    partialFilterExpression: options.partialFilterExpression ?? null,
    unique: options.unique === true,
  };
}

function indexSignature(
  key: Record<string, unknown>,
  options: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    key,
    options: normalizeIndexOptions(options),
  });
}

function schemaIndexSignatures(model: Model<any>): string[] {
  return model.schema.indexes().map(([key, options]) => indexSignature(key, options as Record<string, unknown>));
}

async function collectionExists(model: Model<any>): Promise<boolean> {
  const db = mongoose.connection.db;
  if (!db) {
    return false;
  }

  const collections = await db.listCollections({ name: model.collection.collectionName }, { nameOnly: true }).toArray();
  return collections.length > 0;
}

async function actualIndexSignatures(model: Model<any>): Promise<string[]> {
  if (!(await collectionExists(model))) {
    return [];
  }

  const indexes = await model.collection.indexes();
  return indexes
    .filter((index) => index.name !== '_id_')
    .map((index) => indexSignature(index.key as Record<string, unknown>, index as Record<string, unknown>));
}

export function supportsTransactions(hello: HelloResponse | null | undefined): boolean {
  if (!hello) {
    return false;
  }

  return typeof hello.setName === 'string' || hello.msg === 'isdbgrid';
}

async function readHello(): Promise<HelloResponse | null> {
  const db = mongoose.connection.db;
  if (!db) {
    return null;
  }

  return await db.admin().command({ hello: 1 }) as HelloResponse;
}

async function readMissingIndexes(): Promise<HomologationIndexEntry[]> {
  const missingEntries = await Promise.all(INDEXED_MODELS.map(async ({ model, name }) => {
    const expected = schemaIndexSignatures(model);
    const actual = new Set(await actualIndexSignatures(model));
    const missing = expected.filter((signature) => !actual.has(signature));

    return missing.length > 0 ? { model: name, missing } : null;
  }));

  return missingEntries.filter((entry): entry is HomologationIndexEntry => entry !== null);
}

async function ensureOperationalIndexes(): Promise<void> {
  for (const { model } of INDEXED_MODELS) {
    if (!(await collectionExists(model))) {
      await model.createCollection();
    }

    const actual = new Set(await actualIndexSignatures(model));
    for (const [key, options] of model.schema.indexes()) {
      const signature = indexSignature(key, options as Record<string, unknown>);
      if (!actual.has(signature)) {
        await model.collection.createIndex(
          key as Record<string, 1 | -1>,
          options as Parameters<typeof model.collection.createIndex>[1],
        );
      }
    }
  }
}

async function seedNonProductionData(): Promise<void> {
  const seedPassword = process.env.HOMOLOGATION_SEED_PASSWORD;

  if (!seedPassword) {
    throw new Error('HOMOLOGATION_SEED_PASSWORD is required for the non-production seed.');
  }

  const nodeEnv = process.env.NODE_ENV ?? 'development';
  if (nodeEnv === 'production') {
    throw new Error('Non-production seed is forbidden when NODE_ENV=production.');
  }

  const passwordHash = await hashPassword(seedPassword);

  await runInTransaction(async (session) => {
    const units = [
      { id: 'hml-unit', name: 'Unidade Homologação', acronym: 'HML' },
      { id: 'hml-unit-a', name: 'Unidade Homologação A', acronym: 'HMA' },
      { id: 'hml-unit-b', name: 'Unidade Homologação B', acronym: 'HMB' },
    ];
    for (const unit of units) {
      await UnitModel.updateOne(
        { id: unit.id },
        { $setOnInsert: { ...unit, active: true } },
        { upsert: true, session },
      );
    }

    await UserModel.collection.updateOne(
      { registration: 'hml-admin' },
      {
        $setOnInsert: {
          name: 'Admin Homologação',
          registration: 'hml-admin',
          role: 'ditel_admin',
          situation: 'active',
          unit: null,
          passwordHash,
        },
      },
      { upsert: true, session },
    );

    await UserModel.collection.updateOne(
      { registration: 'hml-unit' },
      {
        $setOnInsert: {
          name: 'Usuária Homologação',
          registration: 'hml-unit',
          role: 'unit_user',
          situation: 'active',
          unit: {
            id: 'hml-unit',
            name: 'Unidade Homologação',
            acronym: 'HML',
          },
          passwordHash,
        },
      },
      { upsert: true, session },
    );

    await UserModel.collection.updateOne(
      { registration: 'hml-ac' },
      {
        $setOnInsert: {
          name: 'Operador AC Homologação',
          registration: 'hml-ac',
          role: 'ac_operator',
          situation: 'active',
          unit: null,
          passwordHash,
        },
      },
      { upsert: true, session },
    );

    for (const unit of units.slice(1)) {
      await UserModel.collection.updateOne(
        { registration: unit.id },
        {
          $setOnInsert: {
            name: `Usuária ${unit.name}`,
            registration: unit.id,
            role: 'unit_user',
            situation: 'active',
            unit,
            passwordHash,
          },
        },
        { upsert: true, session },
      );
    }
  });
}

export async function readHomologationReport(): Promise<HomologationReport> {
  const readiness = await readDatabaseReadiness();
  const hello = readiness.ready ? await readHello() : null;
  const missingIndexes = readiness.ready ? await readMissingIndexes() : [];

  return {
    databaseName: mongoose.connection.db?.databaseName ?? null,
    indexesReady: readiness.ready && missingIndexes.length === 0,
    missingIndexes,
    mongo: readiness.mongo,
    ready: readiness.ready,
    seeded: false,
    transactionSupport: supportsTransactions(hello) ? 'supported' : 'unsupported',
  };
}

export async function bootstrapHomologation(
  options: BootstrapHomologationOptions = {},
): Promise<HomologationReport> {
  const report = await readHomologationReport();

  if (!report.ready) {
    throw new Error('MongoDB is not ready for homologation bootstrap.');
  }

  if (report.transactionSupport !== 'supported') {
    throw new Error('MongoDB deployment does not support transactions required by ATIVUS.');
  }

  await ensureOperationalIndexes();

  if (options.seedNonProd) {
    await seedNonProductionData();
  }

  const after = await readHomologationReport();
  return {
    ...after,
    seeded: options.seedNonProd === true,
  };
}

function formatReport(report: HomologationReport): string {
  return [
    '# ATIVUS homologation verify report',
    '',
    `Database: ${report.databaseName ?? 'unavailable'}`,
    `Mongo ready: ${report.ready ? 'yes' : 'no'}`,
    `Transaction support: ${report.transactionSupport}`,
    `Indexes ready: ${report.indexesReady ? 'yes' : 'no'}`,
    `Synthetic seed applied: ${report.seeded ? 'yes' : 'no'}`,
    '',
    '## Missing indexes',
    ...(report.missingIndexes.length === 0
      ? ['- none']
      : report.missingIndexes.map((entry) => `- ${entry.model}: ${entry.missing.length} missing`)),
  ].join('\n');
}

export function validateHomologationTarget(uri: string, target: HomologationTarget) {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('Destino de homologação inválido.');
  }

  const database = parsed.pathname.replace(/^\//, '').split('/')[0];
  const hostname = parsed.hostname.toLowerCase();
  const isAtlas = parsed.protocol === 'mongodb+srv:'
    && hostname === ATLAS_HOMOLOGATION_HOST
    && database === 'ativus';
  const isLocal = parsed.protocol === 'mongodb:'
    && hostname === '127.0.0.1'
    && Number(parsed.port) === 27018
    && /^ativus_homolog(?:_[a-z0-9][a-z0-9-]{5,47})?$/.test(database)
    && !parsed.username
    && !parsed.password;

  if ((target === 'atlas' && !isAtlas) || (target === 'local' && !isLocal)) {
    throw new Error('Destino de homologação inválido.');
  }

  return { target, database, hostname };
}

export interface HomologationCommandOptions {
  command: 'verify' | 'bootstrap';
  target: HomologationTarget;
  seedNonProd: boolean;
}

export function validateHomologationCommand(options: HomologationCommandOptions): void {
  if (options.target !== 'atlas') return;

  if (options.command === 'bootstrap') {
    throw new Error('Bootstrap não é permitido no Atlas.');
  }
  if (options.seedNonProd) {
    throw new Error('Somente leitura é permitida no Atlas.');
  }
}

export function parseHomologationArguments(argv: string[]) {
  const command = argv[0] === 'bootstrap' || argv[0] === 'verify' ? argv[0] : 'verify';
  let target: HomologationTarget = 'local';
  for (let index = 1; index < argv.length; index += 1) {
    if (argv[index] === '--target') {
      const value = argv[++index];
      if (value !== 'local' && value !== 'atlas') {
        throw new Error('Alvo de homologação inválido.');
      }
      target = value;
    } else if (argv[index] !== '--seed-non-prod') {
      throw new Error(`Argumento de homologação desconhecido: ${argv[index]}`);
    }
  }

  return {
    command,
    seedNonProd: argv.includes('--seed-non-prod'),
    target,
  } as const;
}

export async function runHomologationCli(argv: string[]) {
  const parsed = parseHomologationArguments(argv);
  validateHomologationCommand(parsed);
  const connectionString = process.env.MONGODB_URI;
  if (!connectionString) {
    throw new Error('MONGODB_URI é obrigatória para a homologação.');
  }
  validateHomologationTarget(connectionString, parsed.target);
  await connectToDatabase(connectionString);

  try {
    const report = parsed.command === 'bootstrap'
      ? await bootstrapHomologation({ seedNonProd: parsed.seedNonProd })
      : await readHomologationReport();

    console.log(formatReport(report));

    if (!report.ready || report.transactionSupport !== 'supported' || !report.indexesReady) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectFromDatabase();
  }
}
