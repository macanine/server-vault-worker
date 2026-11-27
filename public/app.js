import { maskIpAddresses } from './privacy.js';

const $ = id => document.getElementById(id);
const field = (form, name) => form.elements.namedItem(name);
const serverForm = $('server-form');
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

let servers = [];
let selectedId = null;
let authFilter = '';
let ipsVisible = false;
let editRecord = null;
let deleteRecord = null;
let revealedCredential = null;
let secretRequest = 0;
let toastTimer;

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('i', `bi bi-${name}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function pill(type) {
  return element('span', type === 'ssh_key' ? 'token-pill is-key' : 'token-pill', type === 'ssh_key' ? 'SSH 私钥' : '密码');
}

function errorAt(id, message = '') {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function notify(message, error = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3600);
}

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${path}`, {
    method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(response.status, result.error ?? `请求失败（${response.status}）`);
  return result;
}

function setAuthenticated(authenticated) {
  $('login-page').hidden = authenticated;
  $('workspace').hidden = !authenticated;
  if (!authenticated) {
    secretRequest++;
    revealedCredential = null;
    $('credential-value').textContent = '';
    $('passphrase-value').textContent = '';
    $('prompt-text').value = '';
    $('admin-token').value = '';
    servers = [];
    selectedId = null;
    authFilter = '';
    ipsVisible = false;
    $('search').value = '';
    editRecord = null;
    deleteRecord = null;
    renderIpToggle();
    renderServers();
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    $('admin-token').focus();
  }
}

async function act(button, action, errorId) {
  if (button.disabled) return;
  button.disabled = true;
  if (errorId) errorAt(errorId);
  try { await action(); }
  catch (error) {
    if (error.status === 401 && errorId !== 'login-error') {
      setAuthenticated(false);
      errorAt('login-error', '会话已失效，请重新登录。');
    } else if (errorId) errorAt(errorId, error.message);
    else notify(error.message, true);
  } finally { button.disabled = false; }
}

async function copy(text, container = document.body) {
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* Clipboard permission can vary. */ }
  }
  const previous = document.activeElement;
  const input = element('textarea', 'visually-hidden');
  input.value = text;
  input.readOnly = true;
  container.append(input);
  input.select();
  const success = document.execCommand('copy');
  input.remove();
  previous?.focus();
  return success;
}

function visibleText(value) {
  return ipsVisible ? value : maskIpAddresses(value);
}

function hostPort(server) {
  const host = visibleText(server.host);
  return `${server.host.includes(':') ? `[${host}]` : host}:${server.port}`;
}

function renderIpToggle() {
  const toggle = $('toggle-ips');
  toggle.setAttribute('aria-pressed', String(ipsVisible));
  toggle.replaceChildren(icon(ipsVisible ? 'eye' : 'eye-slash'), ipsVisible ? '隐藏 IP' : '显示 IP');
}

function selected() { return servers.find(server => server.id === selectedId); }

function selectServer(id) {
  selectedId = id;
  for (const row of $('server-list').children) row.setAttribute('aria-pressed', String(row.dataset.id === id));
  renderDetail();
  if (matchMedia('(max-width: 850px)').matches) $('server-details').scrollIntoView({ block: 'start' });
}

function renderServers() {
  const term = $('search').value.trim().toLowerCase();
  const filtered = servers.filter(server => (!authFilter || server.authType === authFilter) &&
    [server.name, server.host, server.username, server.notes].some(value => value.toLowerCase().includes(term)));
  if (!filtered.some(server => server.id === selectedId)) selectedId = filtered[0]?.id ?? null;
  const keyCount = servers.filter(server => server.authType === 'ssh_key').length;
  $('count-all').textContent = servers.length;
  $('count-password').textContent = servers.length - keyCount;
  $('count-key').textContent = keyCount;
  for (const button of $('server-filters').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.authFilter === authFilter));
  }
  $('server-count').textContent = term || authFilter ? `${filtered.length} 条匹配` : `${servers.length} 台`;
  $('server-list').replaceChildren(...filtered.map(server => {
    const row = element('button', 'server-row');
    row.type = 'button';
    row.dataset.id = server.id;
    row.setAttribute('aria-pressed', String(server.id === selectedId));
    const artwork = element('span', 'row-icon');
    artwork.append(icon('hdd'));
    const text = element('span', 'row-text');
    text.append(element('strong', '', visibleText(server.name)), element('small', '', hostPort(server)));
    row.append(artwork, text, pill(server.authType), icon('chevron-right'));
    row.addEventListener('click', () => selectServer(server.id));
    return row;
  }));
  $('server-empty').hidden = filtered.length > 0;
  $('empty-heading').textContent = servers.length ? '没有匹配的服务器' : '还没有服务器';
  $('empty-description').textContent = servers.length ? '试试其他搜索词或凭据类型。' : '添加第一台服务器，保存地址、登录凭据和备注。';
  $('empty-add').hidden = servers.length > 0;
  renderDetail();
}

function renderDetail() {
  const record = selected();
  $('detail').hidden = !record;
  $('no-selection').hidden = Boolean(record);
  if (!record) {
    for (const id of ['detail-name', 'detail-host', 'detail-user', 'detail-port', 'detail-notes', 'detail-updated']) $(id).textContent = '';
    return;
  }
  $('detail-name').textContent = visibleText(record.name);
  const badge = pill(record.authType);
  $('detail-type').className = badge.className;
  $('detail-type').textContent = badge.textContent;
  $('detail-host').textContent = visibleText(record.host);
  $('detail-port').textContent = record.port;
  $('detail-user').textContent = visibleText(record.username);
  $('detail-notes').textContent = visibleText(record.notes.trim()) || '暂无备注';
  $('detail-updated').textContent = `更新于 ${date.format(record.updatedAt)}`;
}

async function loadServers(preferredId = selectedId) {
  servers = (await request('/servers')).servers;
  selectedId = preferredId;
  renderServers();
}

function showPage(page) {
  const isServers = page === 'servers';
  $('servers-page').hidden = !isServers;
  $('agent-page').hidden = isServers;
  $('nav-servers').setAttribute('aria-current', isServers ? 'page' : 'false');
  $('nav-agent').setAttribute('aria-current', isServers ? 'false' : 'page');
  $('toggle-ips').hidden = !isServers;
  $('breadcrumb').replaceChildren(icon('grid'), ' 凭据库 ', element('span', 'slash', '/'), isServers ? ' 服务器' : ' AI 接入');
}

function updateSecretFields() {
  const enabled = !editRecord || field(serverForm, 'replaceCredential').checked;
  const key = field(serverForm, 'authType').value === 'ssh_key';
  $('secret-fields').hidden = !enabled;
  $('password-field').hidden = key;
  $('key-field').hidden = !key;
  $('passphrase-field').hidden = !key;
  field(serverForm, 'password').required = enabled && !key;
  field(serverForm, 'privateKey').required = enabled && key;
}

function openServer(record = null) {
  editRecord = record;
  serverForm.reset();
  errorAt('server-form-error');
  $('server-dialog-title').textContent = record ? '编辑服务器' : '添加服务器';
  $('edit-secret-option').hidden = !record;
  if (record) {
    for (const name of ['name', 'host', 'port', 'username', 'notes']) field(serverForm, name).value = record[name];
    field(serverForm, 'authType').value = record.authType;
  }
  updateSecretFields();
  $('server-dialog').showModal();
}

async function copyPrompt(serverId = null) {
  const { prompt } = await request('/agent/prompt', { method: 'POST', body: { serverId } });
  if (await copy(prompt)) {
    notify('提示词已复制。');
  } else {
    $('prompt-text').value = prompt;
    $('recopy-prompt').textContent = '复制';
    $('prompt-dialog').showModal();
    $('prompt-text').select();
  }
}

$('login-form').addEventListener('submit', event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type=submit]');
  act(button, async () => {
    await request('/session', { method: 'POST', body: { token: $('admin-token').value } });
    $('admin-token').value = '';
    await loadServers();
    showPage('servers');
    setAuthenticated(true);
  }, 'login-error');
});

$('logout').addEventListener('click', event => act(event.currentTarget, async () => {
  await request('/session', { method: 'DELETE' });
  errorAt('login-error');
  setAuthenticated(false);
}));
$('nav-servers').addEventListener('click', event => act(event.currentTarget, async () => { await loadServers(); showPage('servers'); }));
$('nav-agent').addEventListener('click', () => showPage('agent'));
$('search').addEventListener('input', renderServers);
$('server-filters').addEventListener('click', event => {
  const button = event.target.closest('button[data-auth-filter]');
  if (button) {
    authFilter = button.dataset.authFilter;
    renderServers();
  }
});
$('toggle-ips').addEventListener('click', () => {
  ipsVisible = !ipsVisible;
  renderIpToggle();
  renderServers();
});
$('add-server').addEventListener('click', () => openServer());
$('empty-add').addEventListener('click', () => openServer());
$('edit-server').addEventListener('click', () => openServer(selected()));
field(serverForm, 'authType').addEventListener('change', updateSecretFields);
field(serverForm, 'replaceCredential').addEventListener('change', updateSecretFields);
$('server-dialog').addEventListener('close', () => { serverForm.reset(); editRecord = null; });

serverForm.addEventListener('submit', event => {
  event.preventDefault();
  act(serverForm.querySelector('button[type=submit]'), async () => {
    const values = new FormData(serverForm);
    const record = editRecord;
    const data = { name: values.get('name'), host: values.get('host'), port: Number(values.get('port')),
      username: values.get('username'), notes: values.get('notes') };
    if (record) data.revision = record.revision;
    if (!record || values.has('replaceCredential')) {
      data.credential = values.get('authType') === 'ssh_key'
        ? { type: 'ssh_key', privateKey: values.get('privateKey'), passphrase: values.get('passphrase') }
        : { type: 'password', password: values.get('password') };
    }
    const saved = await request(record ? `/servers/${record.id}` : '/servers', { method: record ? 'PATCH' : 'POST', body: data });
    $('search').value = '';
    authFilter = '';
    await loadServers(saved.id);
    $('server-dialog').close();
    notify('服务器记录已保存。');
  }, 'server-form-error');
});

$('copy-ssh').addEventListener('click', event => act(event.currentTarget, async () => {
  const record = selected();
  if (!record) return;
  const flags = record.authType === 'ssh_key' ? ' -i /path/to/private_key' : '';
  const ssh = `ssh -p ${record.port}${flags} ${record.username}@${record.host}`;
  if (!await copy(ssh)) throw new Error('无法访问剪贴板。');
  notify('SSH 命令已复制。');
}));

$('show-credential').addEventListener('click', event => act(event.currentTarget, async () => {
  const record = selected();
  if (!record) return;
  const started = ++secretRequest;
  const { credential } = await request(`/servers/${record.id}/credential`);
  if (started !== secretRequest || record.id !== selectedId) return;
  revealedCredential = credential;
  const secret = credential.type === 'password' ? credential.password : credential.privateKey;
  $('credential-label').textContent = credential.type === 'password' ? '密码' : 'SSH 私钥';
  $('credential-value').textContent = secret;
  $('passphrase-value').textContent = credential.passphrase ?? '';
  $('credential-passphrase').hidden = !credential.passphrase;
  $('copy-passphrase').hidden = !credential.passphrase;
  $('copy-credential').textContent = '复制凭据';
  $('copy-passphrase').textContent = '复制口令';
  $('credential-dialog').showModal();
}));
$('credential-dialog').addEventListener('close', () => {
  revealedCredential = null;
  $('credential-value').textContent = '';
  $('passphrase-value').textContent = '';
});
$('copy-credential').addEventListener('click', async event => {
  const button = event.currentTarget;
  if (!revealedCredential) return;
  const secret = revealedCredential.type === 'password' ? revealedCredential.password : revealedCredential.privateKey;
  button.textContent = await copy(secret, $('credential-dialog')) ? '已复制' : '请手动复制';
});
$('copy-passphrase').addEventListener('click', async event => {
  const button = event.currentTarget;
  if (revealedCredential?.passphrase) {
    button.textContent = await copy(revealedCredential.passphrase, $('credential-dialog')) ? '已复制' : '请手动复制';
  }
});

$('server-prompt').addEventListener('click', event => act(event.currentTarget, () => copyPrompt(selectedId)));
$('copy-agent').addEventListener('click', event => act(event.currentTarget, () => copyPrompt()));
$('prompt-dialog').addEventListener('close', () => { $('prompt-text').value = ''; });
$('recopy-prompt').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.textContent = await copy($('prompt-text').value, $('prompt-dialog')) ? '已复制' : '请手动复制';
});

$('delete-server').addEventListener('click', () => {
  deleteRecord = selected();
  if (!deleteRecord) return;
  errorAt('delete-error');
  $('delete-message').textContent = `删除「${visibleText(deleteRecord.name)}」的凭据记录？`;
  $('delete-dialog').showModal();
});
$('confirm-delete').addEventListener('click', event => act(event.currentTarget, async () => {
  const record = deleteRecord;
  if (!record) return;
  await request(`/servers/${record.id}?revision=${record.revision}`, { method: 'DELETE' });
  await loadServers(null);
  $('delete-dialog').close();
  notify('已删除服务器记录。');
}, 'delete-error'));
$('delete-dialog').addEventListener('close', () => { deleteRecord = null; });

document.addEventListener('click', event => {
  const close = event.target.closest('button[data-close]');
  if (close) close.closest('dialog').close();
});
$('agent-origin').textContent = `${location.origin}/api/servers`;

try {
  const { authenticated, local } = await request('/session');
  $('logout').hidden = Boolean(local);
  if (authenticated) await loadServers();
  setAuthenticated(authenticated);
} catch (error) {
  setAuthenticated(false);
  errorAt('login-error', error.message);
}
