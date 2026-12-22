import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const equipmentTypeSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    normalizedName: { type: String, trim: true },
    description: { type: String, trim: true, default: '' },
    active: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  },
);

equipmentTypeSchema.index({ active: 1, name: 1 });
equipmentTypeSchema.index({ normalizedName: 1 }, { unique: true, partialFilterExpression: { normalizedName: { $type: 'string' } } });

equipmentTypeSchema.pre('validate', function setNormalizedName(next) {
  if (this.isModified('name') || !this.normalizedName) {
    this.normalizedName = this.name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  }
  next();
});

export type EquipmentTypeDocument = InferSchemaType<typeof equipmentTypeSchema>;
type EquipmentTypeModelType = Model<EquipmentTypeDocument>;

export const EquipmentTypeModel = (mongoose.models.EquipmentType as EquipmentTypeModelType | undefined)
  ?? mongoose.model<EquipmentTypeDocument>('EquipmentType', equipmentTypeSchema);
