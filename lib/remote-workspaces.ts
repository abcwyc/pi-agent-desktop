export interface RemoteWorkspace {
  id: string;
  name: string;
  origin: string;
}

export function remoteOrigin(value: string): string | null {
  const address = value.trim();
  if (!/^https:\/\/[^\s/@?#\\]+\/?$/i.test(address)) return null;
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

export function readRemoteWorkspaces(value: unknown): RemoteWorkspace[] {
  if (!Array.isArray(value)) return [];
  const result: RemoteWorkspace[] = [];
  for (const item of value) {
    if (typeof item?.id !== "string" || !/^[a-f0-9]{32}$/.test(item.id)
      || typeof item.name !== "string" || !item.name.trim() || item.name.length > 64
      || typeof item.origin !== "string" || remoteOrigin(item.origin) !== item.origin
      || result.some(({ id }) => id === item.id)) continue;
    result.push({ id: item.id, name: item.name, origin: item.origin });
  }
  return result;
}
