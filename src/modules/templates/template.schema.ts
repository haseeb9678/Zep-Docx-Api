export const templateTypeDefs = /* GraphQL */ `
    enum TemplateStatus {
        DRAFT
        ACTIVE
        ARCHIVED
    }

    enum TemplateSort { NEWEST OLDEST }

    type Template {
        id: ID!
        name: String!
        recipientCount: Int
        description: String
        subject: String!
        message: String
        signingMode: EnvelopeSigningMode!
        status: TemplateStatus!
        configurationVersion: Int!
        structuralVersion: Int!
        createdAt: String!
        updatedAt: String!
    }

    type TemplatePageInfo {
        hasNextPage: Boolean!
        endCursor: String
        page: Int
    }

    type TemplatePage {
        items: [Template!]!
        pageInfo: TemplatePageInfo!
        totalCount: Int
    }

    type TemplateValidationIssue {
        code: String!
        message: String!
        recipientId: ID
        fieldId: ID
    }

    type TemplateValidationResult {
        valid: Boolean!
        configurationVersion: Int!
        structuralVersion: Int!
        errors: [TemplateValidationIssue!]!
        warnings: [TemplateValidationIssue!]!
    }

    type EnvelopeFromTemplateResult {
        envelopeId: ID!
        configurationVersion: Int!
    }

    input CreateTemplateInput {
        name: String!
        description: String
        subject: String!
        message: String
        signingMode: EnvelopeSigningMode = SEQUENTIAL
    }

    input UpdateTemplateInput {
        name: String
        description: String
        subject: String
        message: String
        signingMode: EnvelopeSigningMode
        status: TemplateStatus
        expectedConfigurationVersion: Int
    }

    input DuplicateTemplateInput {
        name: String
    }

    input TemplateRecipientAssignmentInput {
        templateRecipientId: ID!
        name: String!
        email: String!
        contactId: ID
    }

    input CreateEnvelopeFromTemplateInput {
        expectedConfigurationVersion: Int!
        title: String!
        subject: String
        message: String
        recipientAssignments: [TemplateRecipientAssignmentInput!] = []
        signingOrder: [ID!]
    }

    input SaveEnvelopeAsTemplateInput {
        envelopeId: ID!
        name: String!
        description: String
    }

    type TemplateDocument {
        id: ID!
        name: String!
        sourceAssetId: ID!
        pageCount: Int!
    }

    type TemplateRecipient {
        id: ID!
        roleName: String!
        role: RecipientRole!
        signingOrder: Int!
        colorIndex: Int
        defaultName: String
        defaultEmail: String
    }

    type TemplateField {
        id: ID!
        templateId: ID!
        templateDocumentId: ID!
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

    type TemplatePreparation {
        template: Template!
        document: TemplateDocument
        recipients: [TemplateRecipient!]!
        fields: [TemplateField!]!
    }

    type TemplateFieldBatchResult {
        structuralVersion: Int!
        configurationVersion: Int!
        fields: [TemplateField!]!
    }

    input AddTemplateRecipientInput {
        roleName: String!
        role: RecipientRole!
        signingOrder: Int
        colorIndex: Int
        defaultName: String
        defaultEmail: String
    }

    input UpdateTemplateRecipientInput {
        roleName: String
        role: RecipientRole
        signingOrder: Int
        colorIndex: Int
        defaultName: String
        defaultEmail: String
    }

    input RemoveTemplateRecipientInput {
        reassignTo: ID
        clearAssignedFields: Boolean
    }

    extend type Query {
        templatePreparation(id: ID!): TemplatePreparation!
        myTemplates(first: Int = 20, after: String, status: TemplateStatus, search: String, sort: TemplateSort = NEWEST, page: Int): TemplatePage!
        template(id: ID!): Template!
    }

    extend type Mutation {
        attachTemplateDocument(id: ID!, sourceAssetId: ID!, clearFields: Boolean, expectedConfigurationVersion: Int): TemplateDocument!
        addTemplateRecipient(id: ID!, input: AddTemplateRecipientInput!): TemplateRecipient!
        updateTemplateRecipient(id: ID!, recipientId: ID!, input: UpdateTemplateRecipientInput!): TemplateRecipient!
        removeTemplateRecipient(id: ID!, recipientId: ID!, input: RemoveTemplateRecipientInput): Boolean!
        reorderTemplateRecipients(id: ID!, recipientIds: [ID!]!): [TemplateRecipient!]!
        saveTemplateFields(id: ID!, input: SaveDocumentFieldsInput!, idempotencyKey: String!): TemplateFieldBatchResult!
        createTemplate(input: CreateTemplateInput!, idempotencyKey: String!): Template!
        updateTemplate(id: ID!, input: UpdateTemplateInput!): Template!
        deleteTemplate(id: ID!): Boolean!
        duplicateTemplate(id: ID!, input: DuplicateTemplateInput, idempotencyKey: String!): Template!
        validateTemplate(id: ID!): TemplateValidationResult!
        createEnvelopeFromTemplate(templateId: ID!, input: CreateEnvelopeFromTemplateInput!, idempotencyKey: String!): EnvelopeFromTemplateResult!
        saveEnvelopeAsTemplate(input: SaveEnvelopeAsTemplateInput!, idempotencyKey: String!): Template!
    }
`;
