<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import {
  ApiOutlined,
  CodeOutlined,
  CopyOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons-vue';
import { api, RequestError, type AgentPromptResponse } from '../api';

const emit = defineEmits<{
  (e: 'unauthorized'): void;
}>();

const loading = ref(false);
const errorMessage = ref('');
const data = ref<AgentPromptResponse | null>(null);
const activeTab = ref('skill');
const apiOrigin = `${window.location.origin}/api/servers`;

const cliExamples = [
  { title: '检查认证与连通性', cmd: 'node ~/.agents/skills/server-vault/scripts/sv.mjs auth status' },
  { title: '查看全部服务器（默认打码 IP）', cmd: 'node ~/.agents/skills/server-vault/scripts/sv.mjs list' },
  { title: '模糊查找并远程执行命令（不泄露密码）', cmd: 'node ~/.agents/skills/server-vault/scripts/sv.mjs ssh 德国 -- "uname -a && df -h /"' },
  { title: '追加备注（自动处理 revision 与 409 冲突）', cmd: 'node ~/.agents/skills/server-vault/scripts/sv.mjs update 德国 --append-notes "已完成巡检"' },
];

const endpoints = [
  { method: 'GET', color: 'green', path: '/api/servers', desc: '列出全部服务器（不含凭据）' },
  { method: 'GET', color: 'green', path: '/api/servers/:id', desc: '读取单台详情与最新 revision' },
  { method: 'GET', color: 'blue', path: '/api/servers/:id/credential', desc: '按需读取密码或 SSH 私钥' },
  { method: 'POST', color: 'orange', path: '/api/servers', desc: '新增服务器记录' },
  { method: 'PATCH', color: 'gold', path: '/api/servers/:id', desc: '带 revision 乐观锁更新记录（409 冲突）' },
  { method: 'DELETE', color: 'red', path: '/api/servers/:id?revision=N', desc: '带 revision 删除记录' },
  { method: 'GET', color: 'purple', path: '/api/skill', desc: '获取 Agent Skill 能力描述 JSON' },
];

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(`${label}已复制`);
  } catch {
    message.error('无法访问剪贴板');
  }
}

async function loadPromptData() {
  loading.value = true;
  errorMessage.value = '';
  try {
    data.value = await api.getAgentPrompt(null);
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) {
      emit('unauthorized');
      return;
    }
    errorMessage.value = err instanceof Error ? err.message : '获取接入信息失败。';
  } finally {
    loading.value = false;
  }
}

onMounted(loadPromptData);
</script>

<template>
  <div class="sv-agent-hub">
    <a-card :bordered="false" class="sv-surface-card">
      <div class="sv-hub-header">
        <div>
          <h2 class="sv-section-title">Agent-First 接入中心</h2>
          <p class="sv-muted" style="margin: 4px 0 0">
            推荐使用轻量 Skill + 本地 0600 认证文件，避免把令牌或密码反复贴进对话上下文。
          </p>
        </div>
        <a-button :loading="loading" @click="loadPromptData">
          <template #icon><ReloadOutlined /></template>
          刷新令牌信息
        </a-button>
      </div>

      <a-alert v-if="errorMessage" type="error" show-icon :message="errorMessage" style="margin-bottom: 16px" />

      <a-tabs v-model:activeKey="activeTab">
        <a-tab-pane key="skill">
          <template #tab>
            <SafetyCertificateOutlined />
            Skill 接入（推荐）
          </template>
          <a-skeleton :loading="loading && !data" active :paragraph="{ rows: 4 }">
            <template v-if="data">
              <div class="sv-info-strip">
                <div>
                  <span class="sv-muted">API 基址</span>
                  <div class="sv-mono">{{ data.origin }}</div>
                </div>
                <div>
                  <span class="sv-muted">当前 Agent 令牌</span>
                  <div class="sv-mono">{{ data.tokenMasked ?? '本机直连（免令牌）' }}</div>
                </div>
              </div>

              <div class="sv-code-block" style="margin-top: 16px">
                <div class="sv-code-head">
                  <span>1. 一键写入本地认证配置（<code>~/.config/server-vault/config.json</code>，权限 0600）</span>
                  <a-button size="small" type="primary" ghost @click="copyText(data.cliSetup, '配置命令')">
                    <template #icon><CopyOutlined /></template>
                    复制命令
                  </a-button>
                </div>
                <pre>{{ data.local ? data.cliSetup : `printf '%s' '${data.tokenMasked}' | node ~/.agents/skills/server-vault/scripts/sv.mjs auth set --url ${data.origin} --token-stdin` }}</pre>
                <div v-if="!data.local" class="sv-muted" style="padding: 0 14px 10px; font-size: 12px">
                  为避免界面明文展示令牌，上方预览已脱敏；点击「复制命令」会写入完整命令。
                </div>
              </div>

              <div style="margin-top: 18px">
                <h3 class="sv-subtitle">2. 常用 Skill CLI 指令（零依赖 Node 18+）</h3>
                <div class="sv-example-grid">
                  <div v-for="item in cliExamples" :key="item.cmd" class="sv-example-card">
                    <div class="sv-example-title">{{ item.title }}</div>
                    <div class="sv-example-cmd">
                      <code class="sv-mono">{{ item.cmd }}</code>
                      <a-button size="small" type="text" @click="copyText(item.cmd, '命令')">
                        <template #icon><CopyOutlined /></template>
                      </a-button>
                    </div>
                  </div>
                </div>
              </div>
            </template>
          </a-skeleton>
        </a-tab-pane>

        <a-tab-pane key="prompt">
          <template #tab>
            <RobotOutlined />
            单次提示词
          </template>
          <a-skeleton :loading="loading && !data" active :paragraph="{ rows: 6 }">
            <template v-if="data">
              <div class="sv-code-block">
                <div class="sv-code-head">
                  <span>粘贴给尚未安装 Skill 的任意本机 Agent</span>
                  <a-button size="small" type="primary" @click="copyText(data.prompt, 'AI 提示词')">
                    <template #icon><CopyOutlined /></template>
                    复制完整提示词
                  </a-button>
                </div>
                <pre style="white-space: pre-wrap">{{ data.prompt }}</pre>
              </div>
            </template>
          </a-skeleton>
        </a-tab-pane>

        <a-tab-pane key="api">
          <template #tab>
            <ApiOutlined />
            REST API
          </template>
          <div class="sv-info-strip" style="margin-bottom: 16px">
            <div style="flex: 1">
              <span class="sv-muted">接口基址</span>
              <div class="sv-mono">{{ apiOrigin }}</div>
            </div>
            <a-button size="small" @click="copyText(apiOrigin, 'API 地址')">
              <template #icon><CopyOutlined /></template>
              复制地址
            </a-button>
          </div>
          <div class="sv-endpoint-list">
            <div v-for="ep in endpoints" :key="ep.method + ep.path" class="sv-endpoint-row">
              <a-tag :color="ep.color" style="min-width: 64px; text-align: center; font-weight: 600">{{ ep.method }}</a-tag>
              <code class="sv-mono sv-endpoint-path">{{ ep.path }}</code>
              <span class="sv-muted">{{ ep.desc }}</span>
            </div>
          </div>
          <div style="margin-top: 16px">
            <a-space>
              <CodeOutlined class="sv-muted" />
              <span class="sv-muted" style="font-size: 12.5px">
                所有写操作均需 <code>Content-Type: application/json</code>，远程调用带 <code>Authorization: Bearer &lt;sv_agent_...&gt;</code>。
              </span>
            </a-space>
          </div>
        </a-tab-pane>
      </a-tabs>
    </a-card>
  </div>
</template>
