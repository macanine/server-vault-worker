#!/usr/bin/env node
/**
 * Server Vault CLI (zero dependencies, Node 18+).
 * Stores auth profiles in ~/.config/server-vault/config.json (mode 0600).
 * Keeps passwords, private keys, and agent tokens out of stdout and argv.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const CONFIG_PATH = process.env.SERVER_VAULT_CONFIG || join(homedir(), '.config', 'server-vault', 'config.json');
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const IPV4_RE = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b(?!\.\d)/g;

function maskIp(text) {
  if (!text) return '';
  return String(text).replace(/(^|[^\w])([a-f\d:.]+)/gi, (full, boundary, run) => {
    const val = run.replace(/\.+$/, '');
    const suffix = run.slice(val.length);
    const prefix = /^:[^:]/.test(val) ? ':' : '';
    const addr = val.slice(prefix.length);
    if (addr.indexOf(':') !== addr.lastIndexOf(':')) {
      try {
        const canon = new URL(`http://[${addr}]/`).hostname.slice(1, -1);
        const vis = canon.split('::')[0].split(':').filter(Boolean).slice(0, 2).join(':');
        return `${boundary}${prefix}${vis ? `${vis}:` : ''}••••:…${suffix}`;
      } catch { /* ignore non-IPv6 */ }
    }
    return boundary + val.replace(IPV4_RE, (ip, a, b, c, d) =>
      [a, b, c, d].every(n => Number(n) <= 255) ? `${a}.${b}.•••.•••` : ip
    ) + suffix;
  });
}

function maskToken(token) {
  if (!token) return '(none)';
  if (token.length <= 16) return '***';
  return `${token.slice(0, 12)}…${token.slice(-4)}`;
}

function fail(message, code = 1) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(code);
}

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return { current: 'default', profiles: {} };
  try {
    const parsed = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return { current: 'default', profiles: {} };
    return {
      current: typeof parsed.current === 'string' ? parsed.current : 'default',
      profiles: parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {},
    };
  } catch {
    fail(`无法解析配置文件：${CONFIG_PATH}`);
  }
}

function saveConfig(cfg) {
  const dir = dirname(CONFIG_PATH);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  chmodSync(CONFIG_PATH, 0o600);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  let afterDoubleDash = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      afterDoubleDash = argv.slice(i + 1);
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const name = arg.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          flags[name] = true;
        } else {
          flags[name] = next;
          i++;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags, afterDoubleDash };
}

function readStdinTrimmed(stripTrailingNewline = true) {
  const raw = readFileSync(0, 'utf8');
  return stripTrailingNewline ? raw.replace(/\r?\n$/, '') : raw;
}

function resolveProfile(flags) {
  const cfg = loadConfig();
  const profileName = typeof flags.profile === 'string'
    ? flags.profile
    : (process.env.SERVER_VAULT_PROFILE || cfg.current || 'default');
  const saved = cfg.profiles[profileName] || {};
  const origin = (process.env.SERVER_VAULT_URL || saved.url || '').replace(/\/+$/, '');
  const token = process.env.SERVER_VAULT_TOKEN || saved.token || '';
  return { cfg, profileName, origin, token };
}

async function api(auth, path, { method = 'GET', body } = {}) {
  if (!auth.origin) {
    fail(`尚未配置 Server Vault 地址。请运行：sv auth set --url https://vault.example.com --token-stdin`);
  }
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${auth.origin}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-json error */ }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function resolveServer(auth, query) {
  if (!query) fail('请指定服务器 ID、名称或主机。');
  if (UUID_RE.test(query)) return await api(auth, `/servers/${query}`);
  const { servers } = await api(auth, '/servers');
  const q = query.toLowerCase();
  const exact = servers.filter(s => s.name.toLowerCase() === q || s.host.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const fuzzy = servers.filter(s =>
    s.name.toLowerCase().includes(q) ||
    s.host.toLowerCase().includes(q) ||
    s.id.toLowerCase().startsWith(q)
  );
  if (fuzzy.length === 1) return fuzzy[0];
  if (fuzzy.length === 0) fail(`找不到匹配「${query}」的服务器。`);
  fail(`「${query}」匹配到多台服务器，请使用更精确的名称或 ID：\n` +
    fuzzy.map(s => `  - ${s.id}  ${s.name} (${maskIp(s.host)})`).join('\n'));
}

function buildCredentialFromFlags(flags, required = false) {
  if (flags['password-stdin']) {
    const password = readStdinTrimmed(true);
    if (!password) fail('从 stdin 读取的密码为空。');
    return { type: 'password', password };
  }
  if (typeof flags.password === 'string') {
    if (!flags.password) fail('密码不能为空。');
    return { type: 'password', password: flags.password };
  }
  if (typeof flags['key-file'] === 'string') {
    const privateKey = readFileSync(flags['key-file'], 'utf8');
    const passphrase = flags['passphrase-stdin']
      ? readStdinTrimmed(true)
      : (typeof flags.passphrase === 'string' ? flags.passphrase : '');
    return { type: 'ssh_key', privateKey, passphrase };
  }
  if (flags['key-stdin']) {
    const privateKey = readStdinTrimmed(false);
    return { type: 'ssh_key', privateKey, passphrase: '' };
  }
  if (required) fail('请提供凭据：--password-stdin、--key-file <path> 或 --key-stdin。');
  return undefined;
}

function formatServerTable(servers, raw) {
  if (!servers.length) return '(空)';
  return servers.map(s => {
    const host = raw ? s.host : maskIp(s.host);
    const addr = s.host.includes(':') ? `[${host}]:${s.port}` : `${host}:${s.port}`;
    const auth = s.authType === 'ssh_key' ? 'ssh_key' : 'password';
    const updated = new Date(s.updatedAt).toISOString().slice(0, 16).replace('T', ' ');
    return `${s.id}  ${auth.padEnd(8)}  r${String(s.revision).padEnd(2)}  ${updated}  ${s.name}  (${s.username}@${addr})`;
  }).join('\n');
}

function printUsage() {
  process.stdout.write(`Server Vault CLI (zero-dependency)

Auth commands:
  sv auth set --url <origin> [--token-stdin | --token <tok>] [--profile <name>]
  sv auth status [--profile <name>] [--json]
  sv auth list
  sv auth use <profile>
  sv auth remove [--profile <name>]

Server commands:
  sv list [--search <q>] [--raw] [--json]
  sv get <id|name|host> [--raw] [--json]
  sv cred <id|name|host> --reveal [--json]
  sv add --name <n> --host <h> [--port 22] [--username root] [--notes <t>] (--password-stdin | --key-file <f> | --key-stdin)
  sv update <id|name|host> [--name <n>] [--host <h>] [--port <p>] [--username <u>] [--notes <t> | --append-notes <t>] [--password-stdin | --key-file <f>]
  sv delete <id|name|host> --yes

SSH execution (keeps credentials out of stdout/chat):
  sv ssh <id|name|host> [--timeout 30] [-- <remote command...>]
  sv ssh <id|name|host> --script <local-file>

Config path: ${CONFIG_PATH}
Env overrides: SERVER_VAULT_URL, SERVER_VAULT_TOKEN, SERVER_VAULT_PROFILE
`);
}

async function main() {
  const { positional, flags, afterDoubleDash } = parseArgs(process.argv.slice(2));
  const [cmd, sub, ...rest] = positional;

  if (!cmd || cmd === 'help' || flags.help) {
    printUsage();
    return;
  }

  if (cmd === 'auth') {
    const cfg = loadConfig();
    const profileName = typeof flags.profile === 'string' ? flags.profile : (cfg.current || 'default');
    if (sub === 'set') {
      const url = typeof flags.url === 'string' ? flags.url.replace(/\/+$/, '') : (cfg.profiles[profileName]?.url || '');
      if (!url || !/^https?:\/\//i.test(url)) fail('请提供有效的 --url（例如 https://vault.example.com）。');
      let token = typeof flags.token === 'string' ? flags.token : '';
      if (flags['token-stdin']) token = readStdinTrimmed(true);
      const isLocal = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/i.test(url);
      if (!token && !isLocal) fail('远程地址请通过 --token-stdin 或 --token 提供 sv_agent_* 令牌。');
      cfg.profiles[profileName] = { url, ...(token ? { token } : {}) };
      if (!cfg.current) cfg.current = profileName;
      saveConfig(cfg);
      process.stdout.write(`已保存 profile「${profileName}」→ ${url}（${maskToken(token)}），文件权限 0600。\n`);
      return;
    }
    if (sub === 'list') {
      const names = Object.keys(cfg.profiles);
      if (!names.length) { process.stdout.write('(尚未配置任何 profile)\n'); return; }
      for (const name of names) {
        const mark = name === cfg.current ? '*' : ' ';
        const entry = cfg.profiles[name];
        process.stdout.write(`${mark} ${name}  ${entry.url}  ${maskToken(entry.token)}\n`);
      }
      return;
    }
    if (sub === 'use') {
      const target = rest[0];
      if (!target || !cfg.profiles[target]) fail(`profile「${target || ''}」不存在。`);
      cfg.current = target;
      saveConfig(cfg);
      process.stdout.write(`当前默认 profile 已切换为「${target}」。\n`);
      return;
    }
    if (sub === 'remove') {
      if (!cfg.profiles[profileName]) fail(`profile「${profileName}」不存在。`);
      delete cfg.profiles[profileName];
      if (cfg.current === profileName) cfg.current = Object.keys(cfg.profiles)[0] || 'default';
      saveConfig(cfg);
      process.stdout.write(`已删除 profile「${profileName}」。\n`);
      return;
    }
    if (sub === 'status' || !sub) {
      const auth = resolveProfile(flags);
      let reachable = false;
      let count = null;
      let errorMsg = null;
      if (auth.origin) {
        try {
          const { servers } = await api(auth, '/servers');
          reachable = true;
          count = servers.length;
        } catch (err) {
          errorMsg = err.message;
        }
      }
      const status = {
        configPath: CONFIG_PATH,
        profile: auth.profileName,
        url: auth.origin || null,
        tokenMasked: auth.token ? maskToken(auth.token) : null,
        reachable,
        serverCount: count,
        error: errorMsg,
      };
      if (flags.json) {
        process.stdout.write(JSON.stringify(status, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Profile: ${status.profile}\n` +
          `URL:     ${status.url || '(未配置)'}\n` +
          `Token:   ${status.tokenMasked || '(无)'}\n` +
          `Status:  ${reachable ? `OK（${count} 台服务器）` : `不可达（${errorMsg || '未配置'}）`}\n`
        );
      }
      if (!reachable) process.exitCode = 1;
      return;
    }
    fail(`未知 auth 子命令：${sub}`);
  }

  const auth = resolveProfile(flags);

  if (cmd === 'list') {
    const { servers } = await api(auth, '/servers');
    const q = typeof flags.search === 'string' ? flags.search.trim().toLowerCase() : '';
    const filtered = q
      ? servers.filter(s => [s.name, s.host, s.username, s.notes].some(v => String(v).toLowerCase().includes(q)))
      : servers;
    if (flags.json) {
      process.stdout.write(JSON.stringify(filtered, null, 2) + '\n');
    } else {
      process.stdout.write(formatServerTable(filtered, Boolean(flags.raw)) + '\n');
    }
    return;
  }

  if (cmd === 'get') {
    const rec = await resolveServer(auth, sub);
    if (flags.json) {
      process.stdout.write(JSON.stringify(rec, null, 2) + '\n');
    } else {
      const host = flags.raw ? rec.host : maskIp(rec.host);
      const notes = flags.raw ? rec.notes : maskIp(rec.notes);
      process.stdout.write(
        `ID:       ${rec.id}\n` +
        `Name:     ${rec.name}\n` +
        `Host:     ${host}:${rec.port}\n` +
        `User:     ${rec.username}\n` +
        `Auth:     ${rec.authType}\n` +
        `Revision: ${rec.revision}\n` +
        `Updated:  ${new Date(rec.updatedAt).toISOString()}\n` +
        (notes ? `Notes:\n${notes}\n` : '')
      );
    }
    return;
  }

  if (cmd === 'cred') {
    if (!flags.reveal) {
      fail('出于安全考虑，读取明文凭据需要显式加上 --reveal。如仅需远程执行命令，请改用：sv ssh <target> -- <cmd>');
    }
    const rec = await resolveServer(auth, sub);
    const full = await api(auth, `/servers/${rec.id}/credential`);
    if (flags.json) {
      process.stdout.write(JSON.stringify(full.credential, null, 2) + '\n');
    } else if (full.credential.type === 'password') {
      process.stdout.write(full.credential.password + '\n');
    } else {
      process.stdout.write(full.credential.privateKey);
      if (full.credential.passphrase) {
        process.stderr.write(`Passphrase: ${full.credential.passphrase}\n`);
      }
    }
    return;
  }

  if (cmd === 'add') {
    if (typeof flags.name !== 'string' || typeof flags.host !== 'string') {
      fail('请提供 --name 和 --host。');
    }
    const credential = buildCredentialFromFlags(flags, true);
    const payload = {
      name: flags.name,
      host: flags.host,
      port: flags.port !== undefined ? Number(flags.port) : 22,
      username: typeof flags.username === 'string' ? flags.username : 'root',
      notes: typeof flags.notes === 'string' ? flags.notes : '',
      credential,
    };
    const created = await api(auth, '/servers', { method: 'POST', body: payload });
    process.stdout.write(flags.json
      ? JSON.stringify(created, null, 2) + '\n'
      : `已创建：${created.id}  ${created.name} (r${created.revision})\n`
    );
    return;
  }

  if (cmd === 'update') {
    const credential = buildCredentialFromFlags(flags, false);
    for (let attempt = 0; attempt < 2; attempt++) {
      const rec = await resolveServer(auth, sub);
      const patch = { revision: rec.revision };
      if (typeof flags.name === 'string') patch.name = flags.name;
      if (typeof flags.host === 'string') patch.host = flags.host;
      if (flags.port !== undefined) patch.port = Number(flags.port);
      if (typeof flags.username === 'string') patch.username = flags.username;
      if (typeof flags.notes === 'string') patch.notes = flags.notes;
      else if (typeof flags['append-notes'] === 'string') {
        const old = (rec.notes || '').trim();
        patch.notes = old ? `${old}\n\n${flags['append-notes']}` : flags['append-notes'];
      }
      if (credential) patch.credential = credential;
      if (Object.keys(patch).length === 1) fail('没有提供要更新的字段。');
      try {
        const updated = await api(auth, `/servers/${rec.id}`, { method: 'PATCH', body: patch });
        process.stdout.write(flags.json
          ? JSON.stringify(updated, null, 2) + '\n'
          : `已更新：${updated.id}  ${updated.name} (r${rec.revision} → r${updated.revision})\n`
        );
        return;
      } catch (err) {
        if (err.status === 409 && attempt === 0) continue;
        throw err;
      }
    }
    return;
  }

  if (cmd === 'delete') {
    if (!flags.yes) fail('删除操作需要显式确认：--yes');
    const rec = await resolveServer(auth, sub);
    await api(auth, `/servers/${rec.id}?revision=${rec.revision}`, { method: 'DELETE' });
    process.stdout.write(`已删除：${rec.id}  ${rec.name}\n`);
    return;
  }

  if (cmd === 'ssh') {
    const rec = await resolveServer(auth, sub);
    const { credential } = await api(auth, `/servers/${rec.id}/credential`);
    const remoteCmd = typeof flags.script === 'string'
      ? readFileSync(flags.script, 'utf8')
      : afterDoubleDash.join(' ');
    const timeout = flags.timeout !== undefined ? String(Number(flags.timeout)) : '15';
    const sshArgs = [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=/dev/null',
      '-o', `ConnectTimeout=${timeout}`,
      '-o', 'LogLevel=ERROR',
      '-p', String(rec.port),
    ];
    let tempDir = null;
    try {
      let result;
      if (credential.type === 'password') {
        sshArgs.push(`${rec.username}@${rec.host}`);
        if (remoteCmd) sshArgs.push(remoteCmd);
        result = spawnSync('sshpass', ['-e', 'ssh', ...sshArgs], {
          stdio: 'inherit',
          env: { ...process.env, SSHPASS: credential.password },
        });
        if (result.error?.code === 'ENOENT') fail('本机未安装 sshpass，无法使用密码非交互登录。');
      } else {
        tempDir = mkdtempSync(join(tmpdir(), 'sv-key-'));
        const keyPath = join(tempDir, 'id');
        writeFileSync(keyPath, credential.privateKey, { mode: 0o600 });
        sshArgs.push('-i', keyPath, '-o', 'IdentitiesOnly=yes', `${rec.username}@${rec.host}`);
        if (remoteCmd) sshArgs.push(remoteCmd);
        result = spawnSync('ssh', sshArgs, { stdio: 'inherit' });
      }
      process.exitCode = result.status ?? 1;
    } finally {
      if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    }
    return;
  }

  fail(`未知命令：${cmd}。运行 sv help 查看用法。`);
}

main().catch(err => fail(err.message || String(err)));
