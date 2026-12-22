import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { TRIAGE_STATUSES } from './models/Call.js';

function pathBlock(schema: string, path: string): string {
  const start = schema.indexOf(`  ${path}:`);
  if (start === -1) return '';
  const nextPath = schema.indexOf('\n  /', start + 1);
  const components = schema.indexOf('\ncomponents:', start + 1);
  const end = [nextPath, components].filter((index) => index !== -1).sort((a, b) => a - b)[0] ?? schema.length;
  return schema.slice(start, end);
}

function operationBlock(path: string, method: 'get' | 'post' | 'patch', schema: string): string {
  const block = pathBlock(schema, path);
  const start = block.indexOf(`\n    ${method}:`);
  if (start === -1) return '';
  const nextOperation = block.slice(start + 1).search(/\n    [a-z]+:/);
  const end = nextOperation === -1 ? block.length : start + 1 + nextOperation;
  return block.slice(start, end);
}

describe('OpenAPI contract', () => {
  it('documents readiness and accepts category in EquipmentCreateRequest', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');

    expect(schema).toMatch(/\/readiness:/);
    expect(schema).toMatch(/EquipmentCreateRequest:[\s\S]*category:\s*\{ type: string \}/);
  });

  it('documents the AC patrimonial material contract and its restricted operations', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const collection = pathBlock(schema, '/ac/materials');
    const detail = pathBlock(schema, '/ac/materials/{equipmentId}');

    expect(collection).toContain('operationId: listAcMaterials');
    expect(collection).toContain('operationId: createAcMaterial');
    expect(collection).toContain("schema: { $ref: '#/components/schemas/AcMaterialCreateRequest' }");
    expect(collection).toContain("schema: { $ref: '#/components/schemas/AcMaterialsResponse' }");
    expect(detail).toContain('operationId: getAcMaterial');
    expect(detail).toContain("schema: { $ref: '#/components/schemas/AcMaterial' }");
    expect(schema).toContain('AcMaterialCustody:');
    expect(schema).toContain('scope: { type: string, enum: [AC] }');
    expect(schema).toContain('AcMaterialCreateRequest:');
    expect(schema).toContain('additionalProperties: false');
    expect(schema).toContain('AcMaterialsResponse:');
    expect(schema).toContain('/ac/material-options:');
    expect(schema).toContain('AcMaterialOptionsResponse:');
    expect(schema).toContain('AcMaterialCatalogCreateRequest:');
    expect(schema).toContain("enum: [Almoxarifado Central (AC), Transferências]");

    const catalogCreate = operationBlock('/ac/material-options', 'post', schema);
    expect(catalogCreate).toContain('Somente operadores AC podem cadastrar opções');
    expect(catalogCreate).not.toMatch(/administradores DITEL.*cadastrar/i);
  });

  it('documents that canonical AC locations are required for new materials and legacy values are not rewritten', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const create = operationBlock('/ac/materials', 'post', schema);

    expect(create).toContain('Exclusivo para operador AC');
    expect(create).toContain('Localização canônica');
    expect(create).toContain('valores legados');
  });

  it('documents AC transfer confirmation, idempotency and paginated history', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const collection = pathBlock(schema, '/ac/transfers');
    const detail = pathBlock(schema, '/ac/transfers/{transferId}');

    expect(collection).toContain('operationId: createAcTransfer');
    expect(collection).toContain('operationId: listAcTransfers');
    expect(collection).toContain('Idempotency-Key');
    expect(collection).toContain("schema: { $ref: '#/components/schemas/AcTransferCreateRequest' }");
    expect(collection).toContain("schema: { $ref: '#/components/schemas/AcTransfersResponse' }");
    expect(detail).toContain('operationId: getAcTransfer');
    expect(detail).toContain("schema: { $ref: '#/components/schemas/AcTransfer' }");
    expect(schema).toContain('AcTransferMaterial:');
    expect(schema).toContain('equipmentIds: { type: array, minItems: 1, maxItems: 500, uniqueItems: true');
  });

  it('documents the shared operational maintenance window contract', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = pathBlock(schema, '/admin/operational-maintenance');

    expect(operation).toContain('operationId: getOperationalMaintenance');
    expect(operation).toContain('operationId: updateOperationalMaintenance');
    expect(operation).toContain("schema: { $ref: '#/components/schemas/OperationalMaintenanceUpdateRequest' }");
    expect(schema).toContain('OperationalMaintenanceWindow:');
    expect(schema).toContain('OperationalMaintenanceUpdateRequest:');
  });

  it('documents the AC return lifecycle and idempotency contract', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const collection = pathBlock(schema, '/ac/returns');
    const decision = pathBlock(schema, '/ac/returns/{returnId}/decision');
    expect(collection).toContain('operationId: createAcReturn');
    expect(collection).toContain('Idempotency-Key');
    expect(collection).toContain("schema: { $ref: '#/components/schemas/AcReturnCreateRequest' }");
    expect(decision).toContain('operationId: decideAcReturn');
    expect(decision).toContain("schema: { $ref: '#/components/schemas/AcReturnDecisionRequest' }");
    expect(schema).toContain('AcReturn:');
    expect(schema).toContain('status: { type: string, enum: [Pendente, Aceita, Aguardando recebimento, Recebida, Divergência, Rejeitada, Cancelada] }');
    expect(pathBlock(schema, '/ac/returns/{returnId}/receipt')).toContain('operationId: receiveAcReturn');
    expect(pathBlock(schema, '/ac/returns/{returnId}/divergence')).toContain('operationId: resolveAcReturnDivergence');
    expect(pathBlock(schema, '/ac/returns/{returnId}/cancel')).toContain('operationId: cancelAcReturn');
    expect(pathBlock(schema, '/movements/{id}/cancel')).toContain('operationId: cancelMovement');
  });

  it('documents every backend call queue status returned after triage', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const callQueueItem = schema.match(/CallQueueItem:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(callQueueItem).toContain('status: { type: string, enum:');
    for (const status of ['Aberto', ...TRIAGE_STATUSES]) {
      expect(callQueueItem).toContain(status);
    }
  });

  it('documents 503 AUDIT_UNAVAILABLE for auditable mutation endpoints', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const auditableMutations = [
      ['post', '/admin/users'],
      ['patch', '/admin/users/{userId}'],
      ['post', '/admin/users/{userId}/password-reset'],
      ['post', '/auth/password-change'],
      ['patch', '/admin/users/{userId}/situation'],
      ['post', '/inventory'],
      ['post', '/calls'],
      ['patch', '/calls/{callId}/triage'],
      ['post', '/maintenance'],
      ['patch', '/maintenance/{maintenanceId}'],
      ['post', '/movements'],
      ['patch', '/movements/{id}/decision'],
    ] as const;

    for (const [method, path] of auditableMutations) {
      expect(operationBlock(path, method, schema), `${method.toUpperCase()} ${path}`).toContain(
        "'503': { $ref: '#/components/responses/AuditUnavailable' }",
      );
    }

    expect(schema).toContain('AuditUnavailable:');
    expect(schema).toContain('code: AUDIT_UNAVAILABLE');
    expect(schema).toContain('message: Não foi possível registrar auditoria.');
  });

  it('documents provisional AC document version and emission headers', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = pathBlock(schema, '/ac/transfers/{transferId}/document');
    expect(operation).toContain('X-Document-Template-Version');
    expect(operation).toContain('X-Document-Id');
    expect(operation).toContain('ac-transfer-v1');
    expect(operation).toContain('provisional-not-official');
    expect(operation).toContain('não representa armazenamento permanente');
  });

  it('documents real date filters for every managerial report source', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    for (const path of ['/reports/inventory-summary', '/reports/inventory-summary/export', '/reports/calls-summary', '/reports/movements-summary', '/reports/general']) {
      expect(pathBlock(schema, path), path).toContain("$ref: '#/components/parameters/ReportFrom'");
      expect(pathBlock(schema, path), path).toContain("$ref: '#/components/parameters/ReportTo'");
    }
  });

  it('documents administrative password reset and the must-change-password login state', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const resetOperation = operationBlock('/admin/users/{userId}/password-reset', 'post', schema);
    const sessionContext = schema.match(/SessionContext:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(resetOperation).toContain('operationId: resetAdminUserPassword');
    expect(resetOperation).toContain("schema: { $ref: '#/components/schemas/AdminUserPasswordResetResponse' }");
    expect(resetOperation).not.toContain('requestBody:');
    expect(schema).toContain('AdminUserPasswordResetResponse:');
    expect(schema).toContain('temporaryPassword: { type: string, minLength: 20, writeOnly: true }');
    expect(sessionContext).toContain('mustChangePassword:');
  });

  it('documents administrative user edit with an updatedAt concurrency token and no secrets', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = operationBlock('/admin/users/{userId}', 'patch', schema);
    const request = schema.match(/AdminUserUpdateRequest:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(operation).toContain('operationId: updateAdminUser');
    expect(operation).toContain("$ref: '#/components/schemas/AdminUserUpdateRequest'");
    expect(operation).toContain("'409': { $ref: '#/components/responses/Conflict' }");
    expect(request).toContain('required: [name, registration, role, unit, updatedAt]');
    expect(request).toContain('updatedAt: { type: string, format: date-time }');
    expect(request).not.toMatch(/passwordHash|password|senha|tokenDigest|sessionId/);
  });

  it('documents DITEL call triage with a closed concurrency-token payload and no secrets', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = operationBlock('/calls/{callId}/triage', 'patch', schema);
    const request = schema.match(/TriageRequest:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(operation).toContain('operationId: triageCall');
    expect(operation).toContain('Exclusivo para administrador DITEL');
    expect(operation).toContain('updatedAt');
    expect(operation).toContain("'409': { $ref: '#/components/responses/Conflict' }");
    expect(request).toContain('required: [status, priority, section, updatedAt]');
    expect(request).toContain('additionalProperties: false');
    expect(request).toContain('updatedAt: { type: string, format: date-time }');
    expect(request).not.toMatch(/description|attachments|passwordHash|password|senha|token|tokenDigest|sessionId/);
  });

  it('documents scoped call details with public history and no secrets', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = operationBlock('/calls/{callId}', 'get', schema);
    const details = schema.match(/CallDetails:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(operation).toContain('operationId: getCallDetails');
    expect(operation).toContain('DITEL');
    expect(operation).toContain("schema: { $ref: '#/components/schemas/CallDetails' }");
    expect(details).toContain('required: [id, protocol, problem, subject, description, unit, requestedBy, priority, status, section, equipment, openedAt, updatedAt, attachments, history]');
    expect(details).toContain('history: { type: array, items: { $ref:');
    expect(details).not.toMatch(/createdBy|updatedBy|passwordHash|password|senha|token|tokenDigest|sessionId|registration/);
  });

  it('documents every attachment download MIME accepted by upload flows', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = operationBlock('/attachments/{attachmentId}/download', 'get', schema);

    for (const mime of [
      'application/octet-stream',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
    ]) {
      expect(operation).toContain(mime);
    }
  });

  it('documents upload attachment arrays with the same five-file limit enforced by the API', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const equipmentRequest = schema.match(/EquipmentCreateRequest:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';
    const callRequest = schema.match(/CallRequest:[\s\S]*?(?=\n    [A-Z][A-Za-z]+:|\n  securitySchemes:|$)/)?.[0] ?? '';

    expect(equipmentRequest).toContain('maxItems: 5');
    expect(callRequest).toContain('maxItems: 5');
  });

  it('documents own password change without accepting password hashes or tokens', async () => {
    const schema = await readFile(new URL('../../docs/api/openapi.yaml', import.meta.url), 'utf8');
    const operation = operationBlock('/auth/password-change', 'post', schema);

    expect(operation).toContain('operationId: changeOwnPassword');
    expect(operation).toContain("schema: { $ref: '#/components/schemas/PasswordChangeRequest' }");
    expect(operation).toContain("schema: { $ref: '#/components/schemas/SessionContext' }");
    expect(schema).toContain('PasswordChangeRequest:');
    expect(schema).toContain('additionalProperties: false');
    expect(schema).toContain('newPassword: { type: string, minLength: 8, format: password, writeOnly: true }');
  });
});
