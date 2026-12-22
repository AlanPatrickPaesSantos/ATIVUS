import type { ClientSession } from 'mongoose';

import { EquipmentCatalogItemModel, normalizeCatalogName, type EquipmentCatalogItemKind } from '../models/EquipmentCatalogItem.js';
import { EquipmentModel } from '../models/Equipment.js';
import { createEquipmentType, listEquipmentTypes, type EquipmentTypeListItem } from './equipmentTypeRepository.js';

export type AcMaterialCatalogKind = EquipmentCatalogItemKind | 'type';
export type AcMaterialCatalogOption = { id: string; kind: AcMaterialCatalogKind; name: string; brandId?: string | null; legacy?: boolean };

function legacyId(kind: AcMaterialCatalogKind, name: string): string {
  return `legacy:${kind}:${normalizeCatalogName(name)}`;
}

function typeOption(item: EquipmentTypeListItem): AcMaterialCatalogOption {
  return { id: item.id, kind: 'type', name: item.name };
}

async function legacyOptions(kind: AcMaterialCatalogKind, field: 'type' | 'brand' | 'model'): Promise<AcMaterialCatalogOption[]> {
  const names = await EquipmentModel.distinct(field, { [field]: { $type: 'string', $ne: '' } }).exec();
  return names
    .filter((name): name is string => typeof name === 'string' && Boolean(name.trim()))
    .map((name) => ({ id: legacyId(kind, name), kind, name, legacy: true }));
}

export async function listAcMaterialOptions() {
  const [types, brands, models, legacyTypes, legacyBrands, legacyModels] = await Promise.all([
    listEquipmentTypes(),
    EquipmentCatalogItemModel.find({ kind: 'brand' }).sort({ name: 1 }).lean().exec(),
    EquipmentCatalogItemModel.find({ kind: 'model' }).sort({ name: 1 }).lean().exec(),
    legacyOptions('type', 'type'),
    legacyOptions('brand', 'brand'),
    legacyOptions('model', 'model'),
  ]);

  const catalogBrands = brands.map((item) => ({ id: String(item._id), kind: 'brand' as const, name: item.name, legacy: false }));
  const catalogModels = models.map((item) => ({ id: String(item._id), kind: 'model' as const, name: item.name, brandId: item.brandId ? String(item.brandId) : null, legacy: false }));
  const merge = (catalog: AcMaterialCatalogOption[], legacy: AcMaterialCatalogOption[]) => {
    const known = new Set(catalog.map((item) => normalizeCatalogName(item.name)));
    return [...catalog, ...legacy.filter((item) => !known.has(normalizeCatalogName(item.name)))].sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  };

  return {
    types: merge(types.map(typeOption), legacyTypes),
    brands: merge(catalogBrands, legacyBrands),
    models: merge(catalogModels, legacyModels),
    locations: ['Almoxarifado Central (AC)', 'Transferências'] as const,
  };
}

export async function createAcMaterialCatalogItem(input: { kind: 'brand' | 'model'; name: string; brandId?: string }, session?: ClientSession) {
  const normalizedName = normalizeCatalogName(input.name);
  let brandId = null;
  if (input.kind === 'model' && input.brandId) {
    const brand = await EquipmentCatalogItemModel.findOne({ _id: input.brandId, kind: 'brand' }).session(session ?? null).lean().exec();
    if (!brand) return null;
    brandId = brand._id;
  }
  const scopeKey = `${brandId ? String(brandId) : 'unscoped'}:${normalizedName}`;
  const [created] = await EquipmentCatalogItemModel.create([{
    kind: input.kind,
    name: input.name.trim().replace(/\s+/g, ' '),
    normalizedName,
    scopeKey,
    brandId,
  }], session ? { session } : undefined);
  return { id: String(created._id), kind: created.kind, name: created.name, ...(created.brandId ? { brandId: String(created.brandId) } : {}) };
}

export { createEquipmentType };
