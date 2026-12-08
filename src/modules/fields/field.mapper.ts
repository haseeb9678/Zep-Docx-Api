import type { FieldRecord, FieldView } from "./field.types.js";

export const toFieldView = (field: FieldRecord): FieldView => ({
    id: field.id,
    envelopeId: field.envelopeId,
    documentId: field.documentId,
    recipientId: field.recipientId,
    type: field.type,
    label: field.label,
    placeholder: field.placeholder,
    pageNumber: field.pageNumber,
    x: field.x,
    y: field.y,
    width: field.width,
    height: field.height,
    required: field.required,
    readOnly: field.readOnly,
    valueSource: field.valueSource,
    configuration: field.configuration,
    radioGroupId: field.radioGroupId,
    createdAt: field.createdAt.toISOString(),
    updatedAt: field.updatedAt.toISOString(),
});
