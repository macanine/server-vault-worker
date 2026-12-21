<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { FormInstance } from 'ant-design-vue';
import { ReloadOutlined } from '@ant-design/icons-vue';
import { api, RequestError, type AuthType, type ServerPayload, type ServerSummary } from '../api';

const props = defineProps<{
  open: boolean;
  record: ServerSummary | null;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'saved', server: ServerSummary): void;
  (e: 'unauthorized'): void;
}>();

const formRef = ref<FormInstance>();
const saving = ref(false);
const reloading = ref(false);
const errorMessage = ref('');
const conflict = ref(false);
const activeRevision = ref<number | undefined>(undefined);

const form = reactive({
  name: '',
  host: '',
  port: 22,
  username: 'root',
  notes: '',
  authType: 'password' as AuthType,
  replaceCredential: false,
  password: '',
  privateKey: '',
  passphrase: '',
});

const isEdit = computed(() => Boolean(props.record));
const showSecretFields = computed(() => !isEdit.value || form.replaceCredential);

function populate(record: ServerSummary | null) {
  errorMessage.value = '';
  conflict.value = false;
  activeRevision.value = record?.revision;
  form.name = record?.name ?? '';
  form.host = record?.host ?? '';
  form.port = record?.port ?? 22;
  form.username = record?.username ?? 'root';
  form.notes = record?.notes ?? '';
  form.authType = record?.authType ?? 'password';
  form.replaceCredential = false;
  form.password = '';
  form.privateKey = '';
  form.passphrase = '';
  formRef.value?.clearValidate();
}

watch(
  () => [props.open, props.record] as const,
  ([isOpen, rec]) => {
    if (isOpen) populate(rec);
  },
  { immediate: true },
);

async function reloadLatest() {
  if (!props.record) return;
  reloading.value = true;
  errorMessage.value = '';
  try {
    const latest = await api.getServer(props.record.id);
    activeRevision.value = latest.revision;
    form.name = latest.name;
    form.host = latest.host;
    form.port = latest.port;
    form.username = latest.username;
    form.notes = latest.notes;
    form.authType = latest.authType;
    conflict.value = false;
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) {
      emit('unauthorized');
      return;
    }
    errorMessage.value = err instanceof Error ? err.message : '加载最新版本失败。';
  } finally {
    reloading.value = false;
  }
}

async function handleSubmit() {
  errorMessage.value = '';
  conflict.value = false;
  try {
    await formRef.value?.validate();
  } catch {
    return;
  }

  saving.value = true;
  try {
    const payload: ServerPayload = {
      name: form.name.trim(),
      host: form.host.trim(),
      port: Number(form.port),
      username: form.username.trim(),
      notes: form.notes,
    };
    if (props.record) payload.revision = activeRevision.value ?? props.record.revision;
    if (showSecretFields.value) {
      payload.credential = form.authType === 'ssh_key'
        ? { type: 'ssh_key', privateKey: form.privateKey, passphrase: form.passphrase }
        : { type: 'password', password: form.password };
    }
    const saved = props.record
      ? await api.updateServer(props.record.id, payload)
      : await api.createServer(payload);
    emit('saved', saved);
    emit('update:open', false);
  } catch (err) {
    if (err instanceof RequestError) {
      if (err.status === 401) {
        emit('unauthorized');
        return;
      }
      if (err.status === 409) {
        conflict.value = true;
      }
      errorMessage.value = err.message;
    } else {
      errorMessage.value = '保存失败，请重试。';
    }
  } finally {
    saving.value = false;
  }
}

function handleClose() {
  if (saving.value) return;
  form.password = '';
  form.privateKey = '';
  form.passphrase = '';
  emit('update:open', false);
}
</script>

<template>
  <a-drawer
    :open="open"
    :title="isEdit ? '编辑服务器' : '添加服务器'"
    :width="520"
    :destroy-on-close="true"
    @close="handleClose"
  >
    <a-alert
      v-if="errorMessage"
      :type="conflict ? 'warning' : 'error'"
      show-icon
      :message="errorMessage"
      style="margin-bottom: 16px"
    >
      <template v-if="conflict" #action>
        <a-button size="small" :loading="reloading" @click="reloadLatest">
          <template #icon><ReloadOutlined /></template>
          载入最新
        </a-button>
      </template>
    </a-alert>

    <a-form ref="formRef" layout="vertical" :model="form">
      <a-form-item
        label="服务器名称"
        name="name"
        :rules="[{ required: true, whitespace: true, message: '请填写服务器名称' }]"
      >
        <a-input v-model:value="form.name" placeholder="例如：Bero · 德国" :maxlength="120" />
      </a-form-item>

      <a-row :gutter="12">
        <a-col :xs="24" :sm="16">
          <a-form-item
            label="主机地址（IPv4 / IPv6 / 域名）"
            name="host"
            :rules="[{ required: true, whitespace: true, message: '请填写主机地址' }]"
          >
            <a-input v-model:value="form.host" placeholder="203.0.113.10 或 node.example.com" class="sv-mono" />
          </a-form-item>
        </a-col>
        <a-col :xs="24" :sm="8">
          <a-form-item
            label="SSH 端口"
            name="port"
            :rules="[{ required: true, type: 'number', min: 1, max: 65535, message: '1–65535' }]"
          >
            <a-input-number v-model:value="form.port" :min="1" :max="65535" style="width: 100%" />
          </a-form-item>
        </a-col>
      </a-row>

      <a-row :gutter="12">
        <a-col :xs="24" :sm="12">
          <a-form-item
            label="SSH 用户名"
            name="username"
            :rules="[{ required: true, whitespace: true, message: '请填写用户名' }]"
          >
            <a-input v-model:value="form.username" placeholder="root" class="sv-mono" />
          </a-form-item>
        </a-col>
        <a-col v-if="isEdit" :xs="24" :sm="12">
          <a-form-item label="当前版本">
            <a-tag color="blue" style="margin-top: 4px">revision {{ activeRevision ?? record?.revision }}</a-tag>
          </a-form-item>
        </a-col>
      </a-row>

      <a-form-item label="备注" name="notes">
        <a-textarea
          v-model:value="form.notes"
          :rows="4"
          :maxlength="8000"
          show-count
          placeholder="记录区域、部署服务、域名、后台账号等（展示时会自动对 IP 打码）"
        />
      </a-form-item>

      <a-divider style="margin: 12px 0 16px" />

      <a-form-item v-if="isEdit" style="margin-bottom: 12px">
        <a-space>
          <a-switch v-model:checked="form.replaceCredential" />
          <span>替换登录凭据</span>
        </a-space>
      </a-form-item>

      <template v-if="showSecretFields">
        <a-form-item label="认证方式" name="authType">
          <a-segmented
            v-model:value="form.authType"
            block
            :options="[
              { label: '密码登录', value: 'password' },
              { label: 'SSH 私钥', value: 'ssh_key' },
            ]"
          />
        </a-form-item>

        <a-form-item
          v-if="form.authType === 'password'"
          label="SSH 登录密码"
          name="password"
          :rules="[{ required: true, message: '请填写密码' }]"
        >
          <a-input-password v-model:value="form.password" autocomplete="new-password" placeholder="输入 SSH 密码" />
        </a-form-item>

        <template v-else>
          <a-form-item
            label="SSH 私钥（完整 PEM）"
            name="privateKey"
            :rules="[{ required: true, message: '请粘贴包含 BEGIN / END 的完整私钥' }]"
          >
            <a-textarea
              v-model:value="form.privateKey"
              :rows="5"
              class="sv-mono"
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
            />
          </a-form-item>
          <a-form-item label="私钥口令（可选）" name="passphrase">
            <a-input-password v-model:value="form.passphrase" autocomplete="new-password" placeholder="如无口令可留空" />
          </a-form-item>
        </template>
      </template>
    </a-form>

    <template #footer>
      <div style="display: flex; justify-content: flex-end; gap: 8px">
        <a-button @click="handleClose">取消</a-button>
        <a-button type="primary" :loading="saving" @click="handleSubmit">
          {{ isEdit ? '保存修改' : '创建服务器' }}
        </a-button>
      </div>
    </template>
  </a-drawer>
</template>
