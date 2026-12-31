import { spawnSync } from 'node:child_process';
import { send } from './feishu.mjs';
const [title, body] = process.argv.slice(2);
if (!body) throw new Error('Expected title and body');
if (process.env.IM_ADAPTER) {
  const result = spawnSync(process.env.IM_ADAPTER, [], {
    input: JSON.stringify({title, body}), timeout: 12000, shell: false
  });
  if (result.status !== 0) throw new Error('Notification adapter failed');
} else {
  await send('text', {text: [title, body].filter(Boolean).join('\n')});
}
