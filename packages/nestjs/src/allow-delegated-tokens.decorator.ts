import { SetMetadata } from "@nestjs/common";

import { CANOPY_ALLOW_DELEGATED_TOKENS } from "./tokens.js";

/**
 * Admit an AI agent acting for a person on this route or controller.
 *
 * An agent trades a signed-in person's access token for a `delegated` one
 * (RFC 8693 token exchange): `sub` is the person, `act.sub` the agent, with
 * `act.sub_profile` `ai_agent`. `CanopyTokenGuard` refuses such a token
 * everywhere else, so a route never lets an agent act for someone by
 * accident. Here it is accepted beside the types the verifier already
 * allows, held to the Environment it names, and `CanopyGuard` allows the
 * request only when the person and the agent both hold the permission.
 *
 * ```ts
 * @UseGuards(CanopyTokenGuard, CanopyGuard)
 * @AllowDelegatedTokens()
 * @RequirePermission("tickets.triage", { scope: "org" })
 * @Get()
 * list() {}
 * ```
 *
 * Read `delegation(request.canopyToken)` in the handler to record which
 * agent acted.
 */
export const AllowDelegatedTokens = (): MethodDecorator & ClassDecorator =>
  SetMetadata(CANOPY_ALLOW_DELEGATED_TOKENS, true);
