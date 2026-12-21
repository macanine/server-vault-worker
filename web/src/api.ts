export type AuthType = 'password' | 'ssh_key';

export interface ServerSummary {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  notes: string;
  authType: AuthType;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export type Credential =
  | { type: 'password'; password: string }
  | { type: 'ssh_key'; privateKey: string; passphrase: string };

export interface ServerPayload {
  name: string;
  host: string;
  port: number;
  username: string;
  notes: string;
  revision?: number;
  credential?: Credential;
}

export interface AgentPromptResponse {
  prompt: string;
  cliSetup: string;
  origin: string;
  tokenMasked: string | null;
  local: boolean;
}

export class RequestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const response = await fetch(`/api${path}`, {
    method,
    cache: 'no-store',
    signal,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({} as Record<string, unknown>));
  if (!response.ok) {
    const message = typeof payload.error === 'string' ? payload.error : `请求失败（${response.status}）`;
    throw new RequestError(response.status, message);
  }
  return payload as T;
}

export const api = {
  getSession: () => request<{ authenticated: boolean; local: boolean }>('/session'),
  login: (token: string) => request<{ authenticated: boolean; local: boolean }>('/session', {
    method: 'POST',
    body: { token },
  }),
  logout: () => request<{ authenticated: boolean; local: boolean }>('/session', { method: 'DELETE' }),
  getMeta: () => request<{ name: string; version: string; local: boolean; skillEndpoint: string }>('/meta'),
  listServers: (signal?: AbortSignal) => request<{ servers: ServerSummary[] }>('/servers', { signal }),
  getServer: (id: string, signal?: AbortSignal) => request<ServerSummary>(`/servers/${id}`, { signal }),
  getCredential: (id: string, signal?: AbortSignal) =>
    request<ServerSummary & { credential: Credential }>(`/servers/${id}/credential`, { signal }),
  createServer: (body: ServerPayload) => request<ServerSummary>('/servers', { method: 'POST', body }),
  updateServer: (id: string, body: ServerPayload) =>
    request<ServerSummary>(`/servers/${id}`, { method: 'PATCH', body }),
  deleteServer: (id: string, revision: number) =>
    request<void>(`/servers/${id}?revision=${revision}`, { method: 'DELETE' }),
  getAgentPrompt: (serverId: string | null = null) =>
    request<AgentPromptResponse>('/agent/prompt', { method: 'POST', body: { serverId } }),
};
