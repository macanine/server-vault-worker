<script setup lang="ts">
import { ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { CopyOutlined, KeyOutlined, LockOutlined } from '@ant-design/icons-vue';
import { api, RequestError, type Credential, type ServerSummary } from '../api';

const props = defineProps<{
  open: boolean;
  server: ServerSummary | null;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'unauthorized'): void;
}>();

const loading = ref(false);
const errorMessage = ref('');
const credential = ref<Credential | null>(null);
let controller: AbortController | null = null;

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(`${label}已复制`);
  } catch {
    message.error('无法访问剪贴板');
  }
}

watch(
  () => [props.open, props.server?.id] as const,
  async ([isOpen, id]) => {
    controller?.abort();
    controller = null;
    credential.value = null;
    errorMessage.value = '';
    if (!isOpen || !id) return;

    const current = new AbortController();
    controller = current;
    loading.value = true;
    try {
      const res = await api.getCredential(id, current.signal);
      if (current.signal.aborted) return;
      credential.value = res.credential;
    } catch (err) {
      if (current.signal.aborted) return;
      if (err instanceof RequestError && err.status === 401) {
        emit('unauthorized');
        return;
      }
      errorMessage.value = err instanceof Error ? err.message : '读取凭据失败。';
    } finally {
      if (!current.signal.aborted) loading.value = false;
    }
  },
);

function handleClose() {
  controller?.abort();
  controller = null;
  credential.value = null;
  errorMessage.value = '';
  emit('update:open', false);
}
</script>

<template>
  <a-modal
    :open="open"
    :title="server ? `登录凭据 · ${server.name}` : '登录凭据'"
    :footer="null"
    :width="560"
    @cancel="handleClose"
  >
    <a-alert
      type="info"
      show-icon
      message="凭据仅在内存中临时解密显示，关闭窗口后立即清空。"
      style="margin-bottom: 16px"
    />

    <a-spin :spinning="loading" tip="正在解密凭据…">
      <div style="min-height: 92px">
        <a-alert v-if="errorMessage" type="error" show-icon :message="errorMessage" />

        <template v-else-if="credential">
          <div class="sv-secret-box">
            <div class="sv-secret-head">
              <a-space :size="6">
                <KeyOutlined v-if="credential.type === 'ssh_key'" />
                <LockOutlined v-else />
                <span>{{ credential.type === 'ssh_key' ? 'SSH 私钥' : 'SSH 密码' }}</span>
              </a-space>
              <a-button
                size="small"
                type="primary"
                ghost
                @click="copyText(credential.type === 'password' ? credential.password : credential.privateKey, credential.type === 'password' ? '密码' : '私钥')"
              >
                <template #icon><CopyOutlined /></template>
                复制
              </a-button>
            </div>
            <pre class="sv-secret-value">{{ credential.type === 'password' ? credential.password : credential.privateKey }}</pre>
          </div>

          <div v-if="credential.type === 'ssh_key' && credential.passphrase" class="sv-secret-box" style="margin-top: 12px">
            <div class="sv-secret-head">
              <span>私钥口令</span>
              <a-button size="small" @click="copyText(credential.passphrase, '口令')">
                <template #icon><CopyOutlined /></template>
                复制口令
              </a-button>
            </div>
            <pre class="sv-secret-value">{{ credential.passphrase }}</pre>
          </div>
        </template>
      </div>
    </a-spin>
  </a-modal>
</template>
