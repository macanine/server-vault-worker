<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { message, theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import {
  BulbOutlined,
  CloudServerOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  KeyOutlined,
  LockOutlined,
  LogoutOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from '@ant-design/icons-vue';
import { api, RequestError, type AuthType, type ServerSummary } from './api';
import { maskIpAddresses } from './privacy';
import ServerDrawer from './components/ServerDrawer.vue';
import CredentialModal from './components/CredentialModal.vue';
import AgentHub from './components/AgentHub.vue';

const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
const systemDark = ref(mediaQuery.matches);
const themeMode = ref<'auto' | 'light' | 'dark'>(
  (localStorage.getItem('sv_theme') as 'auto' | 'light' | 'dark') || 'auto',
);
const isDark = computed(() =>
  themeMode.value === 'auto' ? systemDark.value : themeMode.value === 'dark',
);

const themeConfig = computed(() => ({
  algorithm: isDark.value ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    colorPrimary: isDark.value ? '#3b82f6' : '#2563eb',
    borderRadius: 10,
    fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  },
}));

watch(isDark, dark => {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}, { immediate: true });

function cycleTheme() {
  const order: Array<'auto' | 'light' | 'dark'> = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(themeMode.value) + 1) % order.length];
  themeMode.value = next;
  localStorage.setItem('sv_theme', next);
  message.info(next === 'auto' ? '主题：跟随系统' : next === 'dark' ? '主题：深色' : '主题：浅色');
}

const themeLabel = computed(() =>
  themeMode.value === 'auto' ? '自动主题' : themeMode.value === 'dark' ? '深色' : '浅色',
);

// 认证状态
const booting = ref(true);
const authenticated = ref(false);
const isLocal = ref(false);
const loginToken = ref('');
const loginLoading = ref(false);
const loginError = ref('');

// 视图与数据
const activePage = ref<'servers' | 'agent'>('servers');
const servers = ref<ServerSummary[]>([]);
const loadingServers = ref(false);
const lastRefreshed = ref<number | null>(null);
const selectedId = ref<string | null>(null);
const search = ref('');
const authFilter = ref<'all' | AuthType>('all');
const ipsVisible = ref(false);

// 弹窗状态
const drawerOpen = ref(false);
const editTarget = ref<ServerSummary | null>(null);
const credOpen = ref(false);
const deleteLoading = ref(false);
const promptLoading = ref(false);
const searchInputRef = ref<{ focus?: () => void } | null>(null);

const passwordCount = computed(() => servers.value.filter(s => s.authType === 'password').length);
const keyCount = computed(() => servers.value.filter(s => s.authType === 'ssh_key').length);
const latestUpdated = computed(() => {
  if (!servers.value.length) return '—';
  const max = Math.max(...servers.value.map(s => s.updatedAt));
  return formatRelative(max);
});

const filteredServers = computed(() => {
  const q = search.value.trim().toLowerCase();
  return servers.value.filter(s => {
    if (authFilter.value !== 'all' && s.authType !== authFilter.value) return false;
    if (!q) return true;
    return [s.name, s.host, s.username, s.notes].some(v => v.toLowerCase().includes(q));
  });
});

const selectedServer = computed(() =>
  filteredServers.value.find(s => s.id === selectedId.value) ?? filteredServers.value[0] ?? null,
);

watch(filteredServers, list => {
  if (!list.some(s => s.id === selectedId.value)) {
    selectedId.value = list[0]?.id ?? null;
  }
});

const dateFmt = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
function formatDate(ts: number) {
  return dateFmt.format(ts);
}
function formatRelative(ts: number) {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return dateFmt.format(ts);
}

function visible(value: string) {
  return ipsVisible.value ? value : maskIpAddresses(value);
}

function hostPort(server: ServerSummary) {
  const h = visible(server.host);
  return `${server.host.includes(':') ? `[${h}]` : h}:${server.port}`;
}

let listController: AbortController | null = null;

async function fetchServers(preferredId: string | null = selectedId.value) {
  listController?.abort();
  const current = new AbortController();
  listController = current;
  loadingServers.value = true;
  try {
    const res = await api.listServers(current.signal);
    if (current.signal.aborted) return;
    servers.value = res.servers;
    lastRefreshed.value = Date.now();
    if (preferredId && res.servers.some(s => s.id === preferredId)) {
      selectedId.value = preferredId;
    } else {
      selectedId.value = res.servers[0]?.id ?? null;
    }
  } catch (err) {
    if (current.signal.aborted) return;
    if (err instanceof RequestError && err.status === 401) {
      handleUnauthorized('会话已失效，请重新登录。');
      return;
    }
    message.error(err instanceof Error ? err.message : '加载服务器列表失败');
  } finally {
    if (!current.signal.aborted) loadingServers.value = false;
  }
}

function handleUnauthorized(msg?: string) {
  listController?.abort();
  authenticated.value = false;
  servers.value = [];
  selectedId.value = null;
  ipsVisible.value = false;
  drawerOpen.value = false;
  credOpen.value = false;
  loginToken.value = '';
  loginError.value = msg ?? '';
}

async function handleLogin() {
  if (!loginToken.value.trim()) {
    loginError.value = '请输入管理登录密码。';
    return;
  }
  loginLoading.value = true;
  loginError.value = '';
  try {
    await api.login(loginToken.value);
    loginToken.value = '';
    authenticated.value = true;
    activePage.value = 'servers';
    await fetchServers(null);
    message.success('已解锁凭据库');
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : '登录失败。';
  } finally {
    loginLoading.value = false;
  }
}

async function handleLogout() {
  try {
    await api.logout();
  } catch { /* ignore */ }
  handleUnauthorized();
  message.info('已退出登录');
}

function openCreate() {
  editTarget.value = null;
  drawerOpen.value = true;
}

function openEdit(record: ServerSummary) {
  editTarget.value = record;
  drawerOpen.value = true;
}

async function handleSaved(saved: ServerSummary) {
  search.value = '';
  authFilter.value = 'all';
  await fetchServers(saved.id);
  message.success('服务器记录已保存');
}

async function handleDelete(record: ServerSummary) {
  deleteLoading.value = true;
  try {
    await api.deleteServer(record.id, record.revision);
    await fetchServers(null);
    message.success(`已删除「${visible(record.name)}」`);
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) {
      handleUnauthorized('会话已失效，请重新登录。');
      return;
    }
    message.error(err instanceof Error ? err.message : '删除失败');
  } finally {
    deleteLoading.value = false;
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(`${label}已复制`);
  } catch {
    message.error('无法访问剪贴板');
  }
}

function copySshCommand(record: ServerSummary) {
  const flags = record.authType === 'ssh_key' ? ' -i /path/to/private_key' : '';
  const h = record.host.includes(':') ? `[${record.host}]` : record.host;
  copyText(`ssh -p ${record.port}${flags} ${record.username}@${h}`, 'SSH 命令');
}

async function copyServerPrompt(record: ServerSummary) {
  promptLoading.value = true;
  try {
    const res = await api.getAgentPrompt(record.id);
    await copyText(res.prompt, '单台 Agent 提示词');
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) {
      handleUnauthorized('会话已失效，请重新登录。');
      return;
    }
    message.error(err instanceof Error ? err.message : '生成提示词失败');
  } finally {
    promptLoading.value = false;
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!authenticated.value || activePage.value !== 'servers' || drawerOpen.value || credOpen.value) return;
  const el = event.target as HTMLElement | null;
  if (el && (el.closest('input, textarea, select') || el.isContentEditable)) return;
  event.preventDefault();
  searchInputRef.value?.focus?.();
}

function onSystemThemeChange(e: MediaQueryListEvent) {
  systemDark.value = e.matches;
}

onMounted(async () => {
  mediaQuery.addEventListener('change', onSystemThemeChange);
  window.addEventListener('keydown', onKeydown);
  try {
    const session = await api.getSession();
    isLocal.value = session.local;
    authenticated.value = session.authenticated;
    if (session.authenticated) await fetchServers(null);
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : '无法连接服务。';
  } finally {
    booting.value = false;
  }
});

onUnmounted(() => {
  listController?.abort();
  mediaQuery.removeEventListener('change', onSystemThemeChange);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="themeConfig">
    <!-- 启动加载骨架 -->
    <div v-if="booting" class="sv-login-shell">
      <a-spin size="large" tip="正在连接 Server Vault…" />
    </div>

    <!-- 登录界面 -->
    <div v-else-if="!authenticated" class="sv-login-shell">
      <div class="sv-login-theme">
        <a-button shape="round" size="small" @click="cycleTheme">
          <template #icon><BulbOutlined /></template>
          {{ themeLabel }}
        </a-button>
      </div>
      <div class="sv-login-card">
        <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 18px">
          <div class="sv-brand-mark"><SafetyCertificateOutlined /></div>
          <div>
            <h1 style="margin: 0; font-size: 20px; font-weight: 700">Server Vault</h1>
            <p class="sv-muted" style="margin: 2px 0 0; font-size: 13px">AES-256-GCM 加密服务器凭据库</p>
          </div>
        </div>

        <a-alert
          v-if="loginError"
          type="error"
          show-icon
          :message="loginError"
          style="margin-bottom: 16px"
        />

        <a-form layout="vertical" @finish="handleLogin">
          <a-form-item label="管理登录密码">
            <a-input-password
              v-model:value="loginToken"
              size="large"
              placeholder="sv_admin_..."
              autocomplete="current-password"
              autofocus
            />
          </a-form-item>
          <a-button
            type="primary"
            html-type="submit"
            size="large"
            block
            :loading="loginLoading"
          >
            解锁凭据库
          </a-button>
        </a-form>
      </div>
    </div>

    <!-- 主工作台 -->
    <div v-else class="sv-app-shell">
      <header class="sv-header">
        <div class="sv-header-left">
          <div class="sv-brand-mark sm"><SafetyCertificateOutlined /></div>
          <span class="sv-header-title">Server Vault</span>
          <a-segmented
            v-model:value="activePage"
            :options="[
              { label: '服务器', value: 'servers' },
              { label: 'AI 接入', value: 'agent' },
            ]"
            style="margin-left: 8px"
          />
        </div>

        <div class="sv-header-right">
          <a-tooltip v-if="activePage === 'servers'" :title="ipsVisible ? '当前已显示明文 IP' : '默认打码 IPv4/IPv6'">
            <a-button
              :type="ipsVisible ? 'primary' : 'default'"
              :ghost="ipsVisible"
              @click="ipsVisible = !ipsVisible"
            >
              <template #icon>
                <EyeOutlined v-if="ipsVisible" />
                <EyeInvisibleOutlined v-else />
              </template>
              <span class="sv-hide-sm">{{ ipsVisible ? '隐藏 IP' : '显示 IP' }}</span>
            </a-button>
          </a-tooltip>
          <a-tooltip :title="themeLabel">
            <a-button @click="cycleTheme">
              <template #icon><BulbOutlined /></template>
            </a-button>
          </a-tooltip>
          <a-button v-if="!isLocal" danger ghost @click="handleLogout">
            <template #icon><LogoutOutlined /></template>
          </a-button>
        </div>
      </header>

      <main class="sv-main">
        <template v-if="activePage === 'servers'">
          <!-- 概览统计 -->
          <div class="sv-stats-grid">
            <div class="sv-stat-card">
              <div class="sv-stat-label">服务器总数</div>
              <div class="sv-stat-value">{{ servers.length }}</div>
            </div>
            <div class="sv-stat-card">
              <div class="sv-stat-label">密码登录</div>
              <div class="sv-stat-value">{{ passwordCount }}</div>
            </div>
            <div class="sv-stat-card">
              <div class="sv-stat-label">SSH 私钥</div>
              <div class="sv-stat-value">{{ keyCount }}</div>
            </div>
            <div class="sv-stat-card">
              <div class="sv-stat-label">最近变更</div>
              <div class="sv-stat-value" style="font-size: 16px; margin-top: 8px">{{ latestUpdated }}</div>
            </div>
          </div>

          <div class="sv-workspace">
            <!-- 左侧列表 -->
            <section class="sv-surface-card sv-list-card">
              <div class="sv-list-toolbar">
                <div style="display: flex; gap: 8px">
                  <a-input
                    ref="searchInputRef"
                    v-model:value="search"
                    allow-clear
                    placeholder="搜索名称、主机、备注（按 /）"
                  >
                    <template #prefix><SearchOutlined class="sv-muted" /></template>
                  </a-input>
                  <a-tooltip title="刷新列表">
                    <a-button :loading="loadingServers" @click="fetchServers()">
                      <template #icon><ReloadOutlined /></template>
                    </a-button>
                  </a-tooltip>
                  <a-button type="primary" @click="openCreate">
                    <template #icon><PlusOutlined /></template>
                  </a-button>
                </div>
                <a-segmented
                  v-model:value="authFilter"
                  block
                  :options="[
                    { label: `全部 (${servers.length})`, value: 'all' },
                    { label: `密码 (${passwordCount})`, value: 'password' },
                    { label: `私钥 (${keyCount})`, value: 'ssh_key' },
                  ]"
                />
              </div>

              <div class="sv-server-list">
                <a-skeleton v-if="loadingServers && !servers.length" active :paragraph="{ rows: 6 }" style="padding: 12px" />
                <a-empty
                  v-else-if="!filteredServers.length"
                  :description="servers.length ? '没有匹配的服务器' : '还没有服务器'"
                  style="margin: 36px 0"
                >
                  <a-button v-if="!servers.length" type="primary" @click="openCreate">
                    <template #icon><PlusOutlined /></template>
                    添加第一台服务器
                  </a-button>
                </a-empty>
                <template v-else>
                  <button
                    v-for="item in filteredServers"
                    :key="item.id"
                    type="button"
                    class="sv-server-item"
                    :class="{ 'is-active': selectedServer?.id === item.id }"
                    @click="selectedId = item.id"
                  >
                    <span class="sv-item-icon"><CloudServerOutlined /></span>
                    <span class="sv-item-body">
                      <div class="sv-item-name">{{ visible(item.name) }}</div>
                      <div class="sv-item-meta sv-mono">{{ item.username }}@{{ hostPort(item) }}</div>
                    </span>
                    <a-tag :color="item.authType === 'ssh_key' ? 'purple' : 'blue'" style="margin: 0; flex: none">
                      {{ item.authType === 'ssh_key' ? '私钥' : '密码' }}
                    </a-tag>
                  </button>
                </template>
              </div>
            </section>

            <!-- 右侧详情 -->
            <a-card :bordered="false" class="sv-surface-card">
              <a-empty
                v-if="!selectedServer"
                description="从左侧选择一台服务器查看详情与操作"
                style="margin: 64px 0"
              />
              <template v-else>
                <div class="sv-detail-header">
                  <div>
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                      <h2 class="sv-detail-title">{{ visible(selectedServer.name) }}</h2>
                      <a-tag :color="selectedServer.authType === 'ssh_key' ? 'purple' : 'blue'">
                        <template #icon>
                          <KeyOutlined v-if="selectedServer.authType === 'ssh_key'" />
                          <LockOutlined v-else />
                        </template>
                        {{ selectedServer.authType === 'ssh_key' ? 'SSH 私钥' : '密码登录' }}
                      </a-tag>
                      <a-tag>r{{ selectedServer.revision }}</a-tag>
                    </div>
                    <div class="sv-muted" style="font-size: 12.5px; margin-top: 6px">
                      更新于 {{ formatDate(selectedServer.updatedAt) }}（{{ formatRelative(selectedServer.updatedAt) }}）
                      <span v-if="lastRefreshed"> · 已同步</span>
                    </div>
                  </div>

                  <a-space wrap>
                    <a-button type="primary" @click="credOpen = true">
                      <template #icon><LockOutlined /></template>
                      查看凭据
                    </a-button>
                    <a-button @click="copySshCommand(selectedServer)">
                      <template #icon><CodeOutlined /></template>
                      SSH 命令
                    </a-button>
                    <a-button :loading="promptLoading" @click="copyServerPrompt(selectedServer)">
                      <template #icon><RobotOutlined /></template>
                      Agent 提示词
                    </a-button>
                    <a-button @click="openEdit(selectedServer)">
                      <template #icon><EditOutlined /></template>
                      编辑
                    </a-button>
                    <a-popconfirm
                      :title="`确定删除「${visible(selectedServer.name)}」的凭据记录？`"
                      ok-text="确认删除"
                      cancel-text="取消"
                      ok-type="danger"
                      @confirm="handleDelete(selectedServer)"
                    >
                      <a-button danger :loading="deleteLoading">
                        <template #icon><DeleteOutlined /></template>
                      </a-button>
                    </a-popconfirm>
                  </a-space>
                </div>

                <a-descriptions bordered :column="{ xs: 1, sm: 2 }" size="small">
                  <a-descriptions-item label="主机地址">
                    <span class="sv-copy-inline">
                      <code class="sv-mono">{{ visible(selectedServer.host) }}</code>
                      <a-button size="small" type="text" @click="copyText(selectedServer.host, '主机地址')">
                        <template #icon><CopyOutlined /></template>
                      </a-button>
                    </span>
                  </a-descriptions-item>
                  <a-descriptions-item label="SSH 端口">
                    <span class="sv-copy-inline">
                      <code class="sv-mono">{{ selectedServer.port }}</code>
                      <a-button size="small" type="text" @click="copyText(String(selectedServer.port), '端口')">
                        <template #icon><CopyOutlined /></template>
                      </a-button>
                    </span>
                  </a-descriptions-item>
                  <a-descriptions-item label="SSH 用户">
                    <span class="sv-copy-inline">
                      <code class="sv-mono">{{ visible(selectedServer.username) }}</code>
                      <a-button size="small" type="text" @click="copyText(selectedServer.username, '用户名')">
                        <template #icon><CopyOutlined /></template>
                      </a-button>
                    </span>
                  </a-descriptions-item>
                  <a-descriptions-item label="记录 ID">
                    <span class="sv-copy-inline">
                      <code class="sv-mono" style="font-size: 11.5px">{{ selectedServer.id }}</code>
                      <a-button size="small" type="text" @click="copyText(selectedServer.id, '记录 ID')">
                        <template #icon><CopyOutlined /></template>
                      </a-button>
                    </span>
                  </a-descriptions-item>
                </a-descriptions>

                <div class="sv-notes-box">
                  <div style="display: flex; align-items: center; justify-content: space-between">
                    <span style="font-size: 12.5px; font-weight: 600" class="sv-muted">备注信息</span>
                    <a-button
                      v-if="selectedServer.notes"
                      size="small"
                      type="text"
                      @click="copyText(selectedServer.notes, '备注')"
                    >
                      <template #icon><CopyOutlined /></template>
                      复制
                    </a-button>
                  </div>
                  <pre class="sv-notes-content">{{ selectedServer.notes.trim() ? visible(selectedServer.notes) : '暂无备注' }}</pre>
                </div>
              </template>
            </a-card>
          </div>
        </template>

        <AgentHub v-else @unauthorized="handleUnauthorized('会话已失效，请重新登录。')" />
      </main>

      <ServerDrawer
        v-model:open="drawerOpen"
        :record="editTarget"
        @saved="handleSaved"
        @unauthorized="handleUnauthorized('会话已失效，请重新登录。')"
      />

      <CredentialModal
        v-model:open="credOpen"
        :server="selectedServer"
        @unauthorized="handleUnauthorized('会话已失效，请重新登录。')"
      />
    </div>
  </a-config-provider>
</template>
