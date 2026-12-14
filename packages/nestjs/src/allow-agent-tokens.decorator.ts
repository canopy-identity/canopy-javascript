import { SetMetadata } from "@nestjs/common";

import { CANOPY_ALLOW_AGENT_TOKENS } from "./tokens.js";

/**
 * Admit an AI agent's own token on this route or controller.
 *
 * An agent signs in as itself with one of its credentials; its token's
 * `type` is `agent`, its `sub` the agent's id and `sub_profile` `ai_agent`.
 * `CanopyTokenGuard` refuses such a token everywhere else, so a route built
 * for people never admits an agent by accident. Here it is accepted beside
 * the types the verifier already allows, held to the Environment it names,
 * and `CanopyGuard` authorizes it from the agent's own grants, which come
 * back empty once the agent is suspended.
 *
 * ```ts
 * @UseGuards(CanopyTokenGuard, CanopyGuard)
 * @AllowAgentTokens()
 * @RequirePermission("tickets.triage")
 * @Post(":ticketId/triage")
 * triage() {}
 * ```
 *
 * Read `request.canopyToken.type` in the handler when people and agents
 * should be treated differently.
 */
export const AllowAgentTokens = (): MethodDecorator & ClassDecorator =>
  SetMetadata(CANOPY_ALLOW_AGENT_TOKENS, true);
