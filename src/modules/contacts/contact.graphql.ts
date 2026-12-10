import { requireAuth } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { contactService } from "./contact.service.js";

export const contactTypeDefs = /* GraphQL */ `
    enum ContactSort { NAME RECENT }
    type Contact {
        id: ID!
        firstName: String!
        lastName: String
        email: String!
        phone: String
        company: String
        jobTitle: String
        notes: String
        createdAt: String!
        updatedAt: String!
    }
    type ContactPageInfo { hasNextPage: Boolean!, endCursor: String }
    type ContactPage { items: [Contact!]!, pageInfo: ContactPageInfo! }
    input CreateContactInput {
        firstName: String!
        lastName: String
        email: String!
        phone: String
        company: String
        jobTitle: String
        notes: String
    }
    input UpdateContactInput {
        firstName: String
        lastName: String
        email: String
        phone: String
        company: String
        jobTitle: String
        notes: String
    }
    extend type Query {
        myContacts(first: Int = 20, after: String, search: String, sort: ContactSort = NAME): ContactPage!
        contact(id: ID!): Contact!
    }
    extend type Mutation {
        createContact(input: CreateContactInput!): Contact!
        updateContact(id: ID!, input: UpdateContactInput!): Contact!
        deleteContact(id: ID!): Boolean!
    }
`;

export const contactResolvers = {
    Query: {
        myContacts: (_: unknown, args: unknown, context: GraphQLContext) =>
            contactService.list(requireAuth(context.user).id, args),
        contact: (_: unknown, { id }: { id: string }, context: GraphQLContext) =>
            contactService.get(requireAuth(context.user).id, id),
    },
    Mutation: {
        createContact: (_: unknown, { input }: { input: unknown }, context: GraphQLContext) =>
            contactService.create(requireAuth(context.user).id, input),
        updateContact: (_: unknown, { id, input }: { id: string; input: unknown }, context: GraphQLContext) =>
            contactService.update(requireAuth(context.user).id, id, input),
        deleteContact: (_: unknown, { id }: { id: string }, context: GraphQLContext) =>
            contactService.remove(requireAuth(context.user).id, id),
    },
};
