export const fileTypeDefs = /* GraphQL */ `
    enum FilePurpose {
        SOURCE_PDF
        PROFILE_PHOTO
    }

    enum FileStatus {
        PENDING
        UPLOADED
        READY
        FAILED
        DELETED
    }

    type FileAsset {
        id: ID!
        ownerId: ID!
        originalFilename: String!
        mimeType: String!
        sizeBytes: String!
        checksum: String
        pageCount: Int
        purpose: FilePurpose!
        status: FileStatus!
        verifiedAt: String
        uploadExpiresAt: String
        createdAt: String!
    }

    input RequestFileUploadInput {
        filename: String!
        mimeType: String!
        sizeBytes: Int!
        purpose: FilePurpose!
    }

    type FileRequestHeader {
        name: String!
        value: String!
    }

    type FileUploadRequest {
        asset: FileAsset!
        uploadUrl: String!
        method: String!
        requiredHeaders: [FileRequestHeader!]!
        expiresAt: String!
    }

    type FileDownloadRequest {
        downloadUrl: String!
        expiresAt: String!
    }

    extend type Query {
        fileAsset(id: ID!): FileAsset!
    }

    extend type Mutation {
        requestFileUpload(input: RequestFileUploadInput!): FileUploadRequest!
        confirmFileUpload(assetId: ID!): FileAsset!
        requestFileDownload(assetId: ID!): FileDownloadRequest!
        cancelFileUpload(assetId: ID!): Boolean!
    }
`;
