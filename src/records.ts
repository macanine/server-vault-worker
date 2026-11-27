import { seal, unseal } from './crypto';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Password = { type: 'password'; password: string };
type SSHKey = { type: 'ssh_key'; privateKey: string; passphrase: string };

type Server = {
  name: string;
  host: string;
  port: number;
  username: string;
  notes: string;
  credential: Password | SSHKey;
};

type ServerRow = {
  id: string;
  nonce: string;
  ciphertext: string;
  revision: number;
  created_at: number;
  updated_at: number;
};

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, '需要 JSON 对象。');
  return value as Record<string, unknown>;
}

function text(value: unknown, limit: number, label: string, options: { required?: boolean; trim?: boolean } = {}) {
  if (typeof value !== 'string' || value.length > limit) throw new HttpError(400, `${label}最多 ${limit} 个字符。`);
  const result = options.trim ? value.trim() : value;
  if (options.required && !result) throw new HttpError(400, `请填写${label}。`);
  return result;
}

function serverHost(value: unknown): string {
  const host = text(value, 255, '主机地址', { required: true, trim: true }).replace(/^\[(.*)\]$/, '$1');
  if (host.includes(':') && /^[a-f0-9:.]+$/i.test(host)) {
    try { return new URL(`http://[${host}]/`).hostname.slice(1, -1); } catch { /* Invalid IPv6. */ }
  }
  if (/^[a-z0-9][a-z0-9.-]*$/i.test(host) && !host.includes('..')) return host;
  throw new HttpError(400, '请填写 IPv4、IPv6 或域名。');
}

function parseCredential(value: unknown): Server['credential'] {
  const input = object(value);
  if (input.type === 'password') {
    return { type: 'password', password: text(input.password, 4096, '密码', { required: true }) };
  }
  if (input.type === 'ssh_key') {
    const rawKey = text(input.privateKey, 40_000, 'SSH 私钥', { required: true, trim: true }).replace(/\r\n/g, '\n');
    const pem = /^-----BEGIN ([A-Z ]*PRIVATE KEY)-----\n([\s\S]+)\n-----END \1-----$/.exec(rawKey);
    if (!pem || !pem[2].trim()) throw new HttpError(400, '请粘贴完整的 SSH 私钥，包含 BEGIN 和 END 行。');
    return { type: 'ssh_key', privateKey: rawKey + '\n', passphrase: text(input.passphrase ?? '', 4096, '私钥口令') };
  }
  throw new HttpError(400, '请选择密码或 SSH 私钥。');
}

function validateServer(input: Record<string, unknown>): Server {
  const port = input.port ?? 22;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HttpError(400, '端口必须是 1 到 65535 的整数。');
  }
  const username = text(input.username ?? 'root', 64, 'SSH 用户名', { required: true, trim: true });
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(username)) throw new HttpError(400, 'SSH 用户名格式无效。');
  return {
    name: text(input.name, 120, '服务器名称', { required: true, trim: true }), host: serverHost(input.host),
    port, username, notes: text(input.notes ?? '', 8000, '备注'), credential: parseCredential(input.credential),
  };
}

function summary(row: ServerRow, server: Server) {
  const { credential, ...details } = server;
  return {
    ...details, id: row.id, authType: credential.type, revision: row.revision,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export class Records {
  constructor(private db: D1Database, private key: CryptoKey) {}

  private decrypt(row: ServerRow) {
    return unseal<Server>(this.key, row.id, row.revision, row.nonce, row.ciphertext);
  }

  async row(id: string) {
    const row = await this.db.prepare('SELECT * FROM servers WHERE id = ?').bind(id).first<ServerRow>();
    if (!row) throw new HttpError(404, '服务器记录不存在。');
    return row;
  }

  async list() {
    const rows = await this.db.prepare('SELECT * FROM servers ORDER BY updated_at DESC, id').all<ServerRow>();
    return Promise.all(rows.results.map(async row => summary(row, await this.decrypt(row))));
  }

  async get(id: string, reveal: boolean) {
    const row = await this.row(id);
    const server = await this.decrypt(row);
    const details = summary(row, server);
    return reveal ? { ...details, credential: server.credential } : details;
  }

  async create(input: Record<string, unknown>) {
    const record = validateServer(input);
    const id = crypto.randomUUID();
    const now = Date.now();
    const sealed = await seal(this.key, id, 1, record);
    await this.db.prepare('INSERT INTO servers (id, nonce, ciphertext, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .bind(id, sealed.nonce, sealed.ciphertext, now, now).run();
    return summary({ id, ...sealed, revision: 1, created_at: now, updated_at: now }, record);
  }

  async update(id: string, input: Record<string, unknown>) {
    const row = await this.row(id);
    if (input.revision !== row.revision) throw new HttpError(409, '记录已更新，请读取最新版本后再保存。');
    const record = validateServer({ ...await this.decrypt(row), ...input });
    const revision = row.revision + 1;
    const now = Date.now();
    const sealed = await seal(this.key, id, revision, record);
    const result = await this.db.prepare('UPDATE servers SET nonce = ?, ciphertext = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?')
      .bind(sealed.nonce, sealed.ciphertext, revision, now, id, row.revision).run();
    if (result.meta.changes !== 1) throw new HttpError(409, '记录已更新，请读取最新版本后再保存。');
    return summary({ ...row, ...sealed, revision, updated_at: now }, record);
  }

  async delete(id: string, revision: number) {
    const result = await this.db.prepare('DELETE FROM servers WHERE id = ? AND revision = ?').bind(id, revision).run();
    if (result.meta.changes !== 1) throw new HttpError(409, '记录已更新或删除，请刷新后重试。');
  }
}
