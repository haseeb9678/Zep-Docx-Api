import { mergeResolvers } from "@graphql-tools/merge";

import {
    healthResolvers,
} from "../modules/health/health.resolver.js";

import {
    userResolvers,
} from "../modules/users/user.resolver.js";
import { authResolvers } from "../modules/auth/auth.resolver.js";
import { fileResolvers } from "../modules/files/file.resolvers.js";
import { envelopeResolvers } from "../modules/envelopes/envelope.resolvers.js";
import { documentResolvers } from "../modules/documents/document.resolvers.js";
import { recipientResolvers } from "../modules/recipients/recipient.resolvers.js";
import { fieldResolvers } from "../modules/fields/field.resolvers.js";
import { revisionResolvers } from "../modules/revisions/revision.resolvers.js";
import { templateResolvers } from "../modules/templates/template.resolvers.js";
import { signingResolvers } from "../modules/signing/signing.resolvers.js";
import { finalizationResolvers } from "../modules/finalization/finalization.resolvers.js";
import { activityResolvers } from "../modules/activity/activity.resolvers.js";

import { contactResolvers } from "../modules/contacts/contact.graphql.js";
import { adminResolvers } from "../modules/admin/admin.graphql.js";
import { adminAuditResolvers } from "../modules/admin/admin-audit.graphql.js";

// Merge feature resolvers
export const resolvers = mergeResolvers([
    healthResolvers,
    userResolvers,
    authResolvers,
    envelopeResolvers,
    documentResolvers,
    recipientResolvers,
    fieldResolvers,
    revisionResolvers,
    templateResolvers,
    contactResolvers,
    signingResolvers,
    finalizationResolvers,
    fileResolvers,
    activityResolvers,
    adminResolvers,
    adminAuditResolvers,
]);
