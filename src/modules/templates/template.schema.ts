export const templateTypeDefs = /* GraphQL */ `
    enum TemplateStatus {
        DRAFT
        ACTIVE
        ARCHIVED
    }

    type Template {
        id: ID!
        name: String!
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
    }

    type TemplatePage {
        items: [Template!]!
        pageInfo: TemplatePageInfo!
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
    }

    input CreateEnvelopeFromTemplateInput {
        expectedConfigurationVersion: Int!
        title: String!
        subject: String
        message: String
        recipientAssignments: [TemplateRecipientAssignmentInput!] = []
    }

    input SaveEnvelopeAsTemplateInput {
        envelopeId: ID!
        name: String!
        description: String
    }

    extend type Query {
        myTemplates(first: Int = 20, after: String, status: TemplateStatus, search: String): TemplatePage!
        template(id: ID!): Template!
    }

    extend type Mutation {
        createTemplate(input: CreateTemplateInput!, idempotencyKey: String!): Template!
        updateTemplate(id: ID!, input: UpdateTemplateInput!): Template!
        deleteTemplate(id: ID!): Boolean!
        duplicateTemplate(id: ID!, input: DuplicateTemplateInput, idempotencyKey: String!): Template!
        validateTemplate(id: ID!): TemplateValidationResult!
        createEnvelopeFromTemplate(templateId: ID!, input: CreateEnvelopeFromTemplateInput!, idempotencyKey: String!): EnvelopeFromTemplateResult!
        saveEnvelopeAsTemplate(input: SaveEnvelopeAsTemplateInput!, idempotencyKey: String!): Template!
    }
`;
