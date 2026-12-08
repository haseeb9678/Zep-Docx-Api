export const documentTypeDefs = /* GraphQL */ `
    type DocumentSourceAsset {
        id: ID!
        originalFilename: String!
        mimeType: String!
        sizeBytes: String!
        checksum: String!
        verifiedAt: String!
    }

    type EnvelopeDocument {
        id: ID!
        envelopeId: ID!
        sourceAssetId: ID!
        name: String!
        pageCount: Int!
        sourceAsset: DocumentSourceAsset!
        fields: [DocumentField!]!
        createdAt: String!
        updatedAt: String!
    }

    type DocumentMutationResult {
        document: EnvelopeDocument
        configurationVersion: Int!
    }

    input AddDocumentInput {
        assetId: ID!
        name: String!
    }

    input UpdateDocumentInput {
        name: String!
    }

    input ReplaceDocumentInput {
        assetId: ID!
        expectedConfigurationVersion: Int!
        clearExistingFields: Boolean = false
    }

    input RemoveDocumentInput {
        clearExistingFields: Boolean = false
    }

    extend type Query {
        document(envelopeId: ID!): EnvelopeDocument
    }

    extend type Mutation {
        addDocument(
            envelopeId: ID!
            input: AddDocumentInput!
            idempotencyKey: String!
        ): DocumentMutationResult!
        updateDocument(envelopeId: ID!, input: UpdateDocumentInput!): DocumentMutationResult!
        replaceDocument(envelopeId: ID!, input: ReplaceDocumentInput!): DocumentMutationResult!
        removeDocument(envelopeId: ID!, input: RemoveDocumentInput): DocumentMutationResult!
    }
`;
