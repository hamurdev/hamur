import { agentAvatarPrimitive, agentAvatarTags } from '@hamur/ui-dom/agent-avatar'
import { syncAuthorLabels } from '@hamur/ui-dom/server-base'
import { defineParts } from '../internals/primitive'
import { ownParts } from '../internals/own-parts'

export { AGENT_AVATAR_STATES } from '@hamur/ui-core/agent-avatar'
export type {
  AgentAvatarLabelOverrides,
  AgentAvatarLabels,
  AgentAvatarLook,
  AgentAvatarMotion,
  AgentAvatarResolvedMotion,
  AgentAvatarState,
} from '@hamur/ui-core'

const { Root, Face } = defineParts(agentAvatarPrimitive, agentAvatarTags, {
  parts: { root: { ...ownParts('agent-avatar', [], ['status']), liveProps: syncAuthorLabels } },
})

/**
 * An animated face for an agent's state: `<hamur-agent-avatar>` and its Face; it adds its status
 * region as its last child.
 */
export const AgentAvatar = { Root, Face }
