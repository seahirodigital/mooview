import { get, put } from '@vercel/blob';

const pathname = `${process.env.VERCEL_ENV === 'production' ? '' : 'preview/'}workspace/settings.json`;
type Document = { schemaVersion: 1; revision: number; updatedAt: string; settings: Record<string, unknown> };

async function readCurrent(read: typeof get): Promise<{ document: Document | null; etag: string | null }> {
  const result = await read(pathname, { access: 'private', useCache: false });
  if (!result) return { document: null, etag: null };
  if (result.statusCode !== 200 || !result.stream) throw new Error('共有設定を読み込めません。');
  const document = JSON.parse(await new Response(result.stream).text()) as Document;
  if (document.schemaVersion !== 1 || !Number.isInteger(document.revision) || !document.settings) throw new Error('保存済み設定の形式が正しくありません。');
  return { document, etag: result.blob.etag };
}

function validate(value: any): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && value.schemaVersion === 1
    && Array.isArray(value.panels) && value.panels.length >= 1 && value.panels.length <= 12
    && Array.isArray(value.tickers) && value.tickers.length <= 5000
    && Array.isArray(value.watchlistTabs) && value.watchlistTabs.length <= 200
    && value.indicatorDatabase && typeof value.indicatorDatabase === 'object'
    && value.browserSettings && typeof value.browserSettings === 'object'
    && ['grid', 'columns', 'rows'].includes(value.layoutStyle)
    && Buffer.byteLength(JSON.stringify(value), 'utf8') <= 4_000_000;
}

export function createWorkspaceHandler(read = get, write = put) {
return async function handler(request: any, response: any) {
  response.setHeader('Cache-Control', 'no-store, private');
  const origin = request.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: '許可されていないオリジンです。' }); }
    catch { return response.status(403).json({ error: '許可されていないオリジンです。' }); }
  }
  if (!['GET', 'PUT'].includes(request.method)) return response.status(405).json({ error: '対応していない操作です。' });
  try {
    const current = await readCurrent(read);
    const saved = current.document;
    if (request.method === 'GET') return response.status(200).json({ enabled: true, profile: 'desktop', revision: saved?.revision || 0, updatedAt: saved?.updatedAt || null, settings: saved?.settings || null });
    if (!validate(request.body?.settings)) return response.status(400).json({ error: '設定の形式またはサイズを確認してください。' });
    if (!request.body?.force && request.body?.expectedRevision !== (saved?.revision || 0)) return response.status(409).json({ error: '別端末で共有設定が更新されています。' });
    const document: Document = { schemaVersion: 1, revision: (saved?.revision || 0) + 1, updatedAt: new Date().toISOString(), settings: request.body.settings };
    try {
      await write(pathname, JSON.stringify(document), { access: 'private', contentType: 'application/json', allowOverwrite: !!current.etag, ...(current.etag ? { ifMatch: current.etag } : {}) });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'BlobPreconditionFailedError' || name === 'BlobAlreadyExistsError') return response.status(409).json({ error: '別端末で共有設定が更新されています。' });
      throw error;
    }
    return response.status(200).json({ enabled: true, profile: 'desktop', revision: document.revision, updatedAt: document.updatedAt, settings: document.settings });
  } catch (error) {
    console.error('共有設定の処理に失敗しました。', error instanceof Error ? error.message : '不明なエラー');
    return response.status(500).json({ error: '共有設定を保存または読み込めません。' });
  }
}
}

export default createWorkspaceHandler();
