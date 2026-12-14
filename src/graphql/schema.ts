import { mergeTypeDefs } from "@graphql-tools/merge";

import {
    healthTypeDefs,
} from "../modules/health/health.schema.js";

import {
    userTypeDefs,
} from "../modules/users/user.schema.js";
import { authTypeDefs } from "../modules/auth/auth.schema.js";
import { fileTypeDefs } from "../modules/files/file.schema.js";
import { envelopeTypeDefs } from "../modules/envelopes/envelope.schema.js";
import { documentTypeDefs } from "../modules/documents/document.schema.js";
import { recipientTypeDefs } from "../modules/recipients/recipient.schema.js";
import { fieldTypeDefs } from "../modules/fields/field.schema.js";
import { revisionTypeDefs } from "../modules/revisions/revision.schema.js";
import { templateTypeDefs } from "../modules/templates/template.schema.js";
import { signingTypeDefs } from "../modules/signing/signing.schema.js";
import { finalizationTypeDefs } from "../modules/finalization/finalization.schema.js";
import { activityTypeDefs } from "../modules/activity/activity.schema.js";

import { contactTypeDefs } from "../modules/contacts/contact.graphql.js";
import { adminTypeDefs } from "../modules/admin/admin.graphql.js";
import { adminAuditTypeDefs } from "../modules/admin/admin-audit.graphql.js";

// Base GraphQL schema
const baseTypeDefs = /* GraphQL */ `
    type Query {
        _empty: String
    }

    type Mutation {
        _empty: String
    }
`;

// Merge feature schemas
export const typeDefs = mergeTypeDefs([
    baseTypeDefs,
    healthTypeDefs,
    userTypeDefs,
    authTypeDefs,
    envelopeTypeDefs,
    documentTypeDefs,
    recipientTypeDefs,
    fieldTypeDefs,
    revisionTypeDefs,
    templateTypeDefs,
    contactTypeDefs,
    signingTypeDefs,
    finalizationTypeDefs,
    fileTypeDefs,
    activityTypeDefs,
    adminTypeDefs,
    adminAuditTypeDefs,
]);
