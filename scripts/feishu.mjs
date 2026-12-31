import { required } from './config.mjs';

export async function send(type, content) {
  const id = (process.env.FEISHU_RECEIVE_ID || process.env.FEISHU_CHAT_ID || '').trim();
  if (!id) throw new Error('Missing FEISHU_RECEIVE_ID (or FEISHU_CHAT_ID)');
  const rawBase = process.env.FEISHU_BASE_URL?.trim()
    || (process.env.FEISHU_REGION === 'global' ? 'https://open.larksuite.com' : 'https://open.feishu.cn');
  const parsedBase = new URL(rawBase);
  if (parsedBase.protocol !== 'https:') throw new Error('FEISHU_BASE_URL must use https:');
  const base = rawBase.replace(/\/+$/, '');
  let token;
  async function post(path, body) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (!(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(base + '/open-apis/' + path, {
      method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) throw new Error('IM HTTP ' + response.status);
    const result = await response.json();
    if (result.code !== 0) throw new Error('IM error ' + result.code);
    return result;
  }
  token = (await post('auth/v3/tenant_access_token/internal', {
    app_id: required('FEISHU_APP_ID'), app_secret: required('FEISHU_APP_SECRET')
  })).tenant_access_token;
  if (!token) throw new Error('Missing access token');
  if (type === 'file') {
    const upload = await post('im/v1/files', content);
    if (!upload.data?.file_key) throw new Error('Upload failed');
    content = { file_key: upload.data.file_key };
  }
  const kind = id.startsWith('oc_') ? 'chat_id' : 'open_id';
  await post('im/v1/messages?receive_id_type=' + kind, {
    receive_id: id, msg_type: type, content: JSON.stringify(content)
  });
}
