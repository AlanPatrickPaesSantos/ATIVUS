import express, { type RequestHandler, type Router } from 'express';
import mongoose from 'mongoose';

import { AuthError, type SessionContext } from '../auth/sessionService.js';
import { runInTransaction } from '../database/transaction.js';
import { recordAuditEvent } from '../repositories/auditRepository.js';
import { createAcMaterialCatalogItem, createEquipmentType, listAcMaterialOptions } from '../repositories/acMaterialCatalogRepository.js';
import { equipmentTypeNameExists } from '../repositories/equipmentTypeRepository.js';

const MAX_NAME_LENGTH = 80;
const CATALOG_KINDS = ['type', 'brand', 'model'] as const;

function requireCatalogReader(context: SessionContext | undefined): SessionContext {
  if (!context) throw new AuthError(401, 'UNAUTHENTICATED', 'Sessão inválida ou expirada.');
  if (context.role !== 'ac_operator' && context.role !== 'ditel_admin') throw new AuthError(403, 'FORBIDDEN', 'Perfil sem acesso ao catálogo de materiais da AC.');
  return context;
}

function requireCatalogWriter(context: SessionContext | undefined): SessionContext {
  if (!context) throw new AuthError(401, 'UNAUTHENTICATED', 'Sessão inválida ou expirada.');
  if (context.role !== 'ac_operator') throw new AuthError(403, 'FORBIDDEN', 'Somente operadores AC podem cadastrar opções do catálogo.');
  return context;
}

function actor(context: SessionContext) {
  return { id: context.userId, name: context.name, registration: context.registration, role: context.role };
}

type CatalogInput = { kind: 'type' | 'brand'; name: string } | { kind: 'model'; name: string; brandId?: string };

function parseInput(body: unknown): CatalogInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Dados da opção de cadastro inválidos.');
  const input = body as Record<string, unknown>;
  if (!CATALOG_KINDS.includes(input.kind as typeof CATALOG_KINDS[number]) || typeof input.name !== 'string') throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Tipo e nome da opção são obrigatórios.');
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (!name || name.length > MAX_NAME_LENGTH) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Nome da opção inválido.');
  if (Object.keys(input).some((key) => !['kind', 'name', 'brandId'].includes(key))) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Campos inválidos.');
  if (input.kind === 'model' && input.brandId !== undefined && (typeof input.brandId !== 'string' || !mongoose.isValidObjectId(input.brandId))) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Marca do modelo inválida.');
  if (input.kind !== 'model' && input.brandId !== undefined) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'Marca só pode ser informada para modelos.');
  if (input.kind === 'model') return { kind: 'model', name, ...(typeof input.brandId === 'string' ? { brandId: input.brandId } : {}) };
  return { kind: input.kind as 'type' | 'brand', name };
}

export function createAcMaterialCatalogRoutes(requireSession: RequestHandler): Router {
  const router = express.Router();

  router.get('/ac/material-options', requireSession, async (req, res, next) => {
    try {
      requireCatalogReader(req.sessionContext);
      res.json(await listAcMaterialOptions());
    } catch (error) {
      next(error);
    }
  });

  router.post('/ac/material-options', requireSession, async (req, res, next) => {
    try {
      const context = requireCatalogWriter(req.sessionContext);
      const input = parseInput(req.body);
      const result = await runInTransaction(async (session) => {
        if (input.kind === 'type') {
          if (await equipmentTypeNameExists(input.name)) throw new AuthError(409, 'AC_CATALOG_CONFLICT', 'Já existe uma opção com esse nome.');
          const created = await createEquipmentType({ name: input.name }, session);
          await recordAuditEvent({ action: 'ac.material_catalog.create', module: 'ac', userId: context.userId, actor: actor(context), entity: { type: 'equipment_type', id: created.id, label: created.name }, result: 'success', after: created, session });
          return { id: created.id, kind: 'type' as const, name: created.name };
        }
        const created = await createAcMaterialCatalogItem({
          kind: input.kind === 'brand' ? 'brand' : 'model',
          name: input.name,
          ...(input.kind === 'model' && input.brandId ? { brandId: input.brandId } : {}),
        }, session);
        if (!created) throw new AuthError(400, 'INVALID_AC_CATALOG_ITEM', 'A marca selecionada não existe.');
        await recordAuditEvent({ action: 'ac.material_catalog.create', module: 'ac', userId: context.userId, actor: actor(context), entity: { type: `equipment_${input.kind}`, id: created.id, label: created.name }, result: 'success', after: created, session });
        return created;
      });
      res.status(201).json(result);
    } catch (error: any) {
      if (error?.code === 11000) {
        next(new AuthError(409, 'AC_CATALOG_CONFLICT', 'Já existe uma opção com esse nome para o escopo selecionado.'));
        return;
      }
      next(error);
    }
  });

  return router;
}
