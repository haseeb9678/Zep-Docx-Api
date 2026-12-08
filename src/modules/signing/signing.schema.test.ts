import { buildASTSchema } from "graphql";
import { describe, expect, it } from "vitest";

import { typeDefs } from "../../graphql/schema.js";
import { signingResolvers } from "./signing.resolvers.js";

describe("signing validation operation", () => {
    it("is exposed and resolved as a GraphQL query", () => {
        const schema = buildASTSchema(typeDefs);

        expect(schema.getQueryType()?.getFields())
            .toHaveProperty("validateSigningSubmission");
        expect(schema.getMutationType()?.getFields())
            .not.toHaveProperty("validateSigningSubmission");
        expect(signingResolvers.Query)
            .toHaveProperty("validateSigningSubmission");
        expect(signingResolvers.Mutation)
            .not.toHaveProperty("validateSigningSubmission");
    });
});
