import { signURL, useSiteConfig, type HamurEvent } from "hamur/server"

export function unsubscribeForRequest(event: HamurEvent, subscriberId: string) {
  return unsubscribeLink(subscriberId, useSiteConfig(event).tenant)
}

export function unsubscribeLink(subscriberId: string, tenant: string): Promise<string> {
  return signURL(`/unsubscribe/${subscriberId}`, { tenant, purpose: "unsubscribe", ttl: 7 * 24 * 3600 })
}
