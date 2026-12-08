export const fieldTypeDefs = /* GraphQL */ `
    enum DocumentFieldType {
        SIGNATURE
        INITIALS
        TEXT
        FULL_NAME
        EMAIL
        DATE_SIGNED
        TEXTAREA
        NUMBER
        DATE
        CHECKBOX
        RADIO
        DROPDOWN
        ATTACHMENT
    }

    enum DocumentFieldValueSource {
        MANUAL
        PREFILLED
        SYSTEM
    }

    scalar JSON

    type DocumentField {
        id: ID!
        envelopeId: ID!
        documentId: ID!
        recipientId: ID!
        type: DocumentFieldType!
        label: String
        placeholder: String
        pageNumber: Int!
        x: Float!
        y: Float!
        width: Float!
        height: Float!
        required: Boolean!
        readOnly: Boolean!
        valueSource: DocumentFieldValueSource!
        configuration: JSON
        radioGroupId: String
        createdAt: String!
        updatedAt: String!
    }

    type FieldMutationResult {
        fields: [DocumentField!]!
        structuralVersion: Int!
    }

    input DocumentFieldInput {
        recipientId: ID!
        type: DocumentFieldType!
        label: String
        placeholder: String
        pageNumber: Int!
        x: Float!
        y: Float!
        width: Float!
        height: Float!
        required: Boolean = true
        readOnly: Boolean = false
        valueSource: DocumentFieldValueSource = MANUAL
        configuration: JSON
        radioGroupId: String
    }

    input UpdateDocumentFieldInput {
        recipientId: ID
        type: DocumentFieldType
        label: String
        placeholder: String
        pageNumber: Int
        x: Float
        y: Float
        width: Float
        height: Float
        required: Boolean
        readOnly: Boolean
        valueSource: DocumentFieldValueSource
        configuration: JSON
        radioGroupId: String
    }

    input SaveDocumentFieldsInput {
        expectedStructuralVersion: Int!
        operations: [JSON!]!
    }

    extend type Query {
        fields(envelopeId: ID!): [DocumentField!]!
        field(envelopeId: ID!, fieldId: ID!): DocumentField!
    }

    extend type Mutation {
        addField(envelopeId: ID!, input: DocumentFieldInput!, idempotencyKey: String!): FieldMutationResult!
        updateField(envelopeId: ID!, fieldId: ID!, input: UpdateDocumentFieldInput!): FieldMutationResult!
        removeField(envelopeId: ID!, fieldId: ID!): FieldMutationResult!
        saveFields(envelopeId: ID!, input: SaveDocumentFieldsInput!, idempotencyKey: String!): FieldMutationResult!
    }
`;
