# AC Material Catalog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Spec:** `docs/superpowers/specs/2026-12-09-ac-material-catalog-design.md`

## Global Constraints

- Não modificar documentos existentes, equipamentos, históricos ou Atlas de produção.
- Preservar autenticação, autorização AC, auditoria e custódia `Equipment`.
- Valores legados devem continuar utilizáveis sem migração destrutiva.
- Localização de novos materiais é limitada a `Almoxarifado Central (AC)` e `Transferências`.
- Testes backend devem usar `npm test` serial; frontend deve usar Vitest, typecheck e build oficiais.

## Arquivos previstos

- Criar `backend/src/models/EquipmentCatalogItem.ts` e seus testes.
- Modificar `backend/src/models/EquipmentType.ts`, `backend/src/repositories/equipmentTypeRepository.ts` e `backend/src/routes/equipmentTypeRoutes.test.ts` para chave normalizada concorrente.
- Criar `backend/src/repositories/acMaterialCatalogRepository.ts` e `backend/src/routes/acMaterialCatalogRoutes.ts` com testes.
- Modificar `backend/src/repositories/acMaterialsRepository.ts`, `backend/src/routes/acMaterialRoutes.ts`, `backend/src/app.ts` e `backend/src/openapi.test.ts`.
- Modificar `frontend/src/shared/api/contracts.ts`, `frontend/src/features/ac/api/acApi.ts`, `frontend/src/features/ac/api/acQueries.ts`, `frontend/src/features/ac/components/AcMaterialForm.tsx`, `frontend/src/features/ac/pages/AcMaterialsPage.tsx` e testes relacionados.
- Modificar `docs/api/openapi.yaml`.

## Review Focus

- Valores legados fora do catálogo: testar inclusão e preservação sem reescrita.
- Duplicidade concorrente case-insensitive: testar índice e resposta 409.
- Modelo associado à marca: testar associação, modelo sem marca e marca inexistente.
- Localização inválida: testar rejeição server-side mesmo com cliente manipulado.
- Permissões: testar AC/Ditel autorizados e usuário de unidade bloqueado.

### Task 1: Chaves normalizadas e catálogo persistente

**Files:**
- Create: `backend/src/models/EquipmentCatalogItem.ts`
- Test: `backend/src/models/EquipmentCatalogItem.test.ts`
- Modify: `backend/src/models/EquipmentType.ts`, `backend/src/repositories/equipmentTypeRepository.ts`
- Test: `backend/src/routes/equipmentTypeRoutes.test.ts`

- [ ] Escrever testes para normalização, tipos de item, associação opcional de modelo à marca e índice único.
- [ ] Rodar testes e observar falha antes da implementação.
- [ ] Implementar `normalizeCatalogName`, schema de `EquipmentCatalogItem` e `normalizedName`/índice parcial em `EquipmentType`.
- [ ] Rodar testes focados e confirmar aprovação.

### Task 2: Endpoints AC de opções e validação de material

**Files:**
- Create: `backend/src/repositories/acMaterialCatalogRepository.ts`
- Create: `backend/src/routes/acMaterialCatalogRoutes.ts`
- Test: `backend/src/routes/acMaterialCatalogRoutes.test.ts`
- Modify: `backend/src/repositories/acMaterialsRepository.ts`, `backend/src/routes/acMaterialRoutes.ts`, `backend/src/app.ts`
- Modify: `docs/api/openapi.yaml`, `backend/src/openapi.test.ts`

- [ ] Escrever testes RED para listar opções com legados, criar tipo/marca/modelo, permissões, duplicidades, marca inválida e localização inválida.
- [ ] Rodar os testes para confirmar as falhas esperadas.
- [ ] Implementar GET/POST de opções com auditoria, índices e validação server-side; integrar a rota e o contrato OpenAPI.
- [ ] Rodar testes backend focados e confirmar que materiais AC continuam usando o mesmo `Equipment`.

### Task 3: Selects, criação inline e preservação do formulário

**Files:**
- Modify: `frontend/src/shared/api/contracts.ts`, `frontend/src/features/ac/api/acApi.ts`, `frontend/src/features/ac/api/acQueries.ts`
- Modify: `frontend/src/features/ac/components/AcMaterialForm.tsx`, `frontend/src/features/ac/pages/AcMaterialsPage.tsx`
- Test: `frontend/src/features/ac/pages/AcMaterialsPage.test.tsx`, `frontend/src/features/ac/api/acApi.test.ts`

- [ ] Escrever testes RED para carregamento, selects, modal inline, seleção automática, preservação dos campos, localização fixa e estados de erro/carregamento.
- [ ] Rodar testes e confirmar falhas antes do código.
- [ ] Implementar hooks React Query, selects controlados e modal acessível sem duplicar o cadastro AC.
- [ ] Rodar testes frontend focados e ajustar apenas o necessário.

### Task 4: Validação completa e compatibilidade

**Files:**
- Modify only files from Tasks 1–3 if a regression requires a fix.

- [ ] Rodar backend completo, typecheck, build e testes de integração.
- [ ] Rodar frontend completo, typecheck, build e Playwright AC quando disponível.
- [ ] Rodar lint OpenAPI e `git diff --check`.
- [ ] Executar `graphify update .` conforme as instruções do repositório.
- [ ] Auditar o diff para confirmar que dashboard, inventário geral, movimentações, Atlas e credenciais não foram alterados.
