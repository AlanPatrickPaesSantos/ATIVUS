import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

export type EquipmentCatalogItemKind = 'brand' | 'model';

export function normalizeCatalogName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

const equipmentCatalogItemSchema = new Schema(
  {
    kind: { type: String, required: true, enum: ['brand', 'model'] satisfies EquipmentCatalogItemKind[] },
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true, trim: true },
    scopeKey: { type: String, required: true, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'EquipmentCatalogItem', default: null },
  },
  { timestamps: true },
);

equipmentCatalogItemSchema.index({ kind: 1, scopeKey: 1 }, { unique: true });
equipmentCatalogItemSchema.index({ kind: 1, normalizedName: 1 });

export type EquipmentCatalogItemDocument = InferSchemaType<typeof equipmentCatalogItemSchema>;
type EquipmentCatalogItemModelType = Model<EquipmentCatalogItemDocument>;

export const EquipmentCatalogItemModel = (mongoose.models.EquipmentCatalogItem as EquipmentCatalogItemModelType | undefined)
  ?? mongoose.model<EquipmentCatalogItemDocument>('EquipmentCatalogItem', equipmentCatalogItemSchema);
