import { getStore, type OrbitStore } from "@orbitcollect/db";
import { ensureRootEnvLoaded } from "./server-config";

export async function getInitializedStore(): Promise<OrbitStore> {
  ensureRootEnvLoaded();
  return getStore();
}
