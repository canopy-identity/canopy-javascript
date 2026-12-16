/**
 * `@canopy-io/node` — the official TypeScript client for Canopy.
 *
 * Types are generated from Canopy's published OpenAPI document, so every
 * request and response shape here is the one the API actually serves.
 * See `scripts/generate-types.ts`.
 */

export { Canopy } from "./canopy.js";

export { CanopyClient, isCursorPagination } from "./client.js";
export type {
  CallOptions,
  CanopyClientOptions,
  Collection,
  ConditionalResult,
  CursorPagination,
  OffsetPagination,
  Pagination,
  PartialSuccess,
  RequestOptions,
} from "./client.js";

export {
  AGENT_TTL_MS,
  DEFAULT_MAX_NODES,
  LocalAuthorizer,
  MAX_TTL_MS,
} from "./authorizer.js";
export type {
  AccessibleNodes,
  LocalAuthorizationQuery,
  PrincipalType,
  SubjectOptions,
  LocalAuthorizerOptions,
  LocalAuthorizerStats,
  LocalDecision,
  LocalDecisionEvent,
  LocalDenialReason,
  ReplayChangesOptions,
  ReplayChangesResult,
} from "./authorizer.js";
export type {
  AppliedChange,
  AuthorizationChange,
  InvalidatedSubject,
} from "./invalidation.js";

export { paginate, Paginator } from "./pagination.js";
export type { PageFetcher, PageParams, PaginateOptions } from "./pagination.js";

export {
  CanopyAuthorizerError,
  CanopyConnectionError,
  CanopyError,
  CanopyTokenError,
  isCanopyAuthorizerError,
  isCanopyConnectionError,
  isCanopyError,
  isCanopyTokenError,
} from "./errors.js";
export type { CanopyErrorBody } from "./errors.js";

export { authorizationErrorStatus, tokenErrorStatus } from "./status.js";
export type { FailureStatus } from "./status.js";

export { CanopyAgent } from "./agent.js";
export type {
  AgentCredential,
  AgentToken,
  AgentTokenCallOptions,
  CanopyAgentOptions,
} from "./agent.js";

export {
  delegation,
  orgContext,
  principalOf,
  TokenVerifier,
} from "./verify.js";
export type {
  CanopyDelegation,
  CanopyOrgContext,
  CanopyPrincipal,
  CanopyTokenClaims,
  VerifyCallOptions,
  TokenVerifierOptions,
} from "./verify.js";

export { Agents } from "./resources/agents.js";
export type {
  AgentAssignmentItem,
  AgentCredentialItem,
  AgentItem,
  AgentOrganizationSuspensionItem,
} from "./resources/agents.js";
export { Assignments } from "./resources/assignments.js";
export type { AssignmentItem } from "./resources/assignments.js";
export { Identities } from "./resources/identities.js";
export type {
  IdentityAssignmentItem,
  IdentityItem,
  IdentitySessionItem,
} from "./resources/identities.js";
export { Organizations } from "./resources/organizations.js";
export type {
  OrganizationDirectoryGroupItem,
  OrganizationInviteItem,
  OrganizationItem,
  OrganizationMemberItem,
  OrganizationStaffActivityItem,
} from "./resources/organizations.js";
export { Permissions } from "./resources/permissions.js";
export type { PermissionItem } from "./resources/permissions.js";
export { Roles } from "./resources/roles.js";
export type { RoleItem } from "./resources/roles.js";

export {
  isWebhookEvent,
  verifyWebhookSignature,
  WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
} from "./webhooks.js";
export type {
  VerifyWebhookSignatureInput,
  WebhookDelivery,
  WebhookEvent,
  WebhookEventData,
  WebhookEventName,
  WebhookHeaders,
} from "./webhooks.js";

export { withConcurrency, withIdempotency } from "./schema.js";
export type {
  ConcurrencyOptions,
  IdempotencyOptions,
  OperationId,
  QueryParams,
  RequestBody,
  ResponseBody,
  Schema,
} from "./schema.js";

export type { components, operations, paths } from "./generated/types.js";
