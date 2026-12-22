# Catálogo controlado no cadastro de materiais AC

## Intenção

Substituir os campos livres de tipo, marca, modelo e localização no cadastro de materiais AC por opções controladas, mantendo o cadastro dentro do formulário, a custódia canônica em `Equipment` e a compatibilidade com materiais legados.

## Objetivos e não objetivos

- Objetivos: listar opções autorizadas, cadastrar novas opções com auditoria, impedir duplicidades concorrentes e restringir localização a `Almoxarifado Central (AC)` ou `Transferências` para novos materiais.
- Não objetivos: reformular o módulo AC, alterar equipamentos existentes, migrar valores históricos, criar relacionamento obrigatório para documentos legados ou modificar movimentações patrimoniais.

## Abordagens consideradas

1. Catálogo único novo para tipo, marca e modelo. Foi descartado porque exigiria substituir ou migrar o `EquipmentType` existente.
2. Reutilizar `EquipmentType` para tipos e criar `EquipmentCatalogItem` para marcas/modelos. Escolhida por preservar o contrato existente, evitar migração destrutiva e permitir unicidade no banco.
3. Derivar todos os catálogos de `Equipment`. Foi descartada porque não fornece cadastro auditável nem proteção robusta contra concorrência.

## Decisões

- `EquipmentType` continuará sendo a fonte persistida de tipos. Uma chave normalizada e índice parcial único protegerão novos registros contra diferenças de maiúsculas/minúsculas; documentos antigos sem a chave continuarão válidos.
- `EquipmentCatalogItem` armazenará `brand` e `model`, com `model.brandId` opcional. Novos modelos recebem a marca selecionada quando houver; modelos sem marca continuam permitidos para compatibilidade e casos em que não exista relação cadastrada.
- `GET /ac/material-options` agregará tipos ativos, marcas, modelos e as duas localizações. Também incluirá valores distintos encontrados em `Equipment` como opções legadas, sem alterar seus documentos.
- `POST /ac/material-options` aceitará `kind: type|brand|model`, nome e, para modelo, `brandId` opcional. Somente `ac_operator` poderá criar opções; `ditel_admin` poderá consultar, mas não criar. A operação será auditada e idempotente por unicidade normalizada.
- O cadastro de material validará no servidor a localização canônica e continuará gravando o mesmo documento `Equipment` com `unit: null` e `custody: { scope: 'AC', unit: null }`.
- O frontend usará selects e um modal reutilizável no próprio formulário. Ao criar uma opção, atualizará as opções e selecionará o novo valor sem perder os demais campos.

## Compatibilidade e segurança

Valores históricos não cadastrados permanecem nos equipamentos e podem aparecer como opções legadas. Nenhum documento existente será reescrito. A autorização, validação, auditoria, unicidade e custódia serão aplicadas no backend; o frontend não será mecanismo de segurança.

## Fora de escopo

Inventário, dashboard, movimentações, Atlas de produção, migrações, importações, permissões globais e alterações de credenciais.
