export const healthTypeDefs = `#graphql
    type Health {
        success: Boolean!
        message: String!
        uptime: Float!
        timestamp: String!
    }

    extend type Query {
        health: Health!
    }
`;