import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';

const production = process.argv.includes('--production');
const file = new URL(production ? '../.env.production.json' : '../.dev.vars', import.meta.url);

if (process.argv.includes('--show-token')) {
  const content = await readFile(file, 'utf8');
  const token = production ? JSON.parse(content).VAULT_ADMIN_TOKEN : /^VAULT_ADMIN_TOKEN=(sv_admin_[\w-]{43})$/m.exec(content)?.[1];
  if (!token) throw new Error('请先运行对应环境的 setup 命令。');
  console.log(token);
} else {
  const secret = () => randomBytes(32).toString('base64url');
  const content = production ? JSON.stringify({
    VAULT_ENCRYPTION_KEY: secret(), VAULT_ADMIN_TOKEN: `sv_admin_${secret()}`, VAULT_AGENT_TOKEN: `sv_agent_${secret()}`,
  }, null, 2) + '\n' : `VAULT_ENCRYPTION_KEY=${secret()}\n`;
  try {
    await writeFile(file, content, { flag: 'wx', mode: 0o600 });
    console.log(production ? '已创建生产密钥文件。' : '已创建本地 .dev.vars。');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.log('密钥文件已存在，继续使用原密钥。');
  }
  await chmod(file, 0o600);
  if (production) console.log('运行 npm run login:token -- --production 可查看网页登录密码。');
}
