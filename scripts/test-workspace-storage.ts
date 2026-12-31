import assert from 'node:assert/strict';
import { createWorkspaceHandler } from '../api/workspace-settings';

let contents: string | null = null;
let etag = '';
const read: any = async () => contents === null ? null : { statusCode: 200, stream: new Response(contents).body, blob: { etag } };
const write: any = async (_path: string, data: string, options: any) => {
  if ((contents !== null && !options.allowOverwrite) || (options.ifMatch && options.ifMatch !== etag)) {
    const error = new Error('競合'); error.name = 'BlobPreconditionFailedError'; throw error;
  }
  contents = data; etag = `etag-${Date.now()}`; return { etag };
};
const handler = createWorkspaceHandler(read, write);
async function request(method: string, body?: unknown, origin?: string) {
  let output: any; let status = 0;
  const response = { setHeader() {}, status(code: number) { status = code; return this; }, json(value: unknown) { output = value; } };
  await handler({ method, body, headers: { host: 'example.test', ...(origin ? { origin } : {}) } }, response);
  return { status, output };
}
async function run() {
  const settings = { schemaVersion: 1, panels: [{}], tickers: [], watchlistTabs: [], indicatorDatabase: {}, browserSettings: {}, layoutStyle: 'grid' };
  assert.equal((await request('GET')).output.revision, 0);
  assert.equal((await request('PUT', { settings, expectedRevision: 0 })).output.revision, 1);
  assert.equal((await request('GET')).output.revision, 1);
  assert.equal((await request('PUT', { settings, expectedRevision: 0 })).status, 409);
  assert.equal((await request('PUT', { settings, expectedRevision: 1 }, 'https://other.test')).status, 403);
  assert.equal((await request('PUT', { settings, expectedRevision: 1 })).output.revision, 2);
  console.log('共有設定の保存・再読込・競合・送信元制限を確認しました。');
}
void run();
