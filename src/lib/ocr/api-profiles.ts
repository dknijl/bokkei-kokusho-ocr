import { validEndpoint } from "./custom-api.ts";
import type { EncryptedKey } from "./key-storage.ts";

export type ApiProfile = { name: string; endpoint: string; model: string; encryptedKey?: EncryptedKey };
export const apiProfilesKey = "bokkei-custom-api-profiles-v1";

export function profileId(profile: Pick<ApiProfile, "endpoint" | "model">): string {
  return JSON.stringify([profile.endpoint, profile.model]);
}

export function readApiProfiles(): ApiProfile[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(apiProfilesKey) || "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(p => p && typeof p.name === "string" && typeof p.model === "string" && validEndpoint(p.endpoint))
      .map(p => ({ name: p.name, model: p.model, encryptedKey: p.encryptedKey,
        endpoint: p.endpoint === "https://api.anthropic.com/v1/messages" ? "https://api.anthropic.com/v1/chat/completions" : p.endpoint }));
  } catch { return []; }
}
