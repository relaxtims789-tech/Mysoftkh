import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../../config';
import { badRequest } from '../../common/errors';
import { randomToken } from '../../common/crypto';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const CONTENT_TYPE = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;

/** Detects the real image type from the file's first bytes (the client's MIME type is not trusted). */
function sniff(buf: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** KOOMPI Cloud storage: every call answers { success, data }. */
async function kstorage<T = any>(method: string, route: string, body?: unknown): Promise<T> {
  const k = config.kstorage!;
  const res = await fetch(`${k.url}${route}`, {
    method,
    headers: { 'x-api-key': k.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(`KOOMPI storage ${method} ${route}: ${res.status} ${json.message ?? json.error ?? ''}`.trim());
  return json.data as T;
}

/** Upload one file to KOOMPI storage (public) and return its permanent URL. */
export async function kstorageUpload(name: string, contentType: string, buf: Buffer): Promise<{ url: string; objectId: string }> {
  const tok = await kstorage<{ uploadUrl: string; objectId: string }>('POST', '/upload-token', { filename: name, contentType, size: buf.length, visibility: 'public' });
  const put = await fetch(tok.uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: new Uint8Array(buf), signal: AbortSignal.timeout(60000) });
  if (!put.ok) throw new Error(`KOOMPI storage upload: ${put.status}`);
  await kstorage('POST', '/complete', { objectId: tok.objectId });
  const u = await kstorage<{ url: string }>('GET', `/objects/${encodeURIComponent(tok.objectId)}/url`);
  return { url: u.url, objectId: tok.objectId };
}

/**
 * Stores logos and profile photos with unguessable names, in the first storage that is configured:
 * - KOOMPI Cloud storage bucket (KSTORAGE_URL / KSTORAGE_API_KEY), served from its public https address;
 * - Vercel Blob (BLOB_READ_WRITE_TOKEN);
 * - otherwise the local disk under STORAGE_DIR/uploads, served at /uploads/.
 */
@Injectable()
export class UploadsService {
  private readonly log = new Logger('Uploads');

  async saveImage(file: Express.Multer.File | undefined, kind: 'logo' | 'photo' | 'certificate'): Promise<string> {
    if (!file?.buffer?.length) throw badRequest('Choose an image file.', 'NO_FILE');
    if (file.buffer.length > MAX_IMAGE_BYTES) throw badRequest('The image is larger than 2 MB.', 'FILE_TOO_LARGE');
    const ext = sniff(file.buffer);
    if (!ext) throw badRequest('Only PNG, JPEG or WebP images are allowed.', 'BAD_FILE_TYPE');
    const name = `${kind}-${randomToken(18)}.${ext}`;
    if (config.kstorage) {
      return (await kstorageUpload(name, CONTENT_TYPE[ext], file.buffer)).url;
    }
    if (config.blobToken) {
      const { put } = await import('@vercel/blob');
      const blob = await put(`uploads/${name}`, file.buffer, { access: 'public', contentType: CONTENT_TYPE[ext], token: config.blobToken, addRandomSuffix: false });
      return blob.url;
    }
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(config.uploadsDir, name), file.buffer);
    return `/uploads/${name}`;
  }

  remove(url: string | null | undefined) {
    if (!url) return;
    if (url.startsWith('/uploads/')) {
      fs.rm(path.join(config.uploadsDir, path.basename(url)), { force: true }, () => undefined);
    } else if (config.kstorage && !/\.blob\.vercel-storage\.com\//.test(url)) {
      // Find the object whose public URL this is, then delete it (best effort: a leftover file is harmless).
      kstorage<any>('GET', '/objects')
        .then((list) => {
          const items: any[] = Array.isArray(list) ? list : list?.objects ?? list?.items ?? [];
          const hit = items.find((o) => o.url === url || (o.id && url.includes(o.id)) || (o.objectId && url.includes(o.objectId)) || (o.key && url.endsWith(o.key)));
          const id = hit?.id ?? hit?.objectId;
          return id ? kstorage('DELETE', `/objects/${encodeURIComponent(id)}`) : undefined;
        })
        .catch((e) => this.log.warn(`Could not delete ${url}: ${(e as Error).message}`));
    } else if (config.blobToken && /^https:\/\/[^/]+\.blob\.vercel-storage\.com\//.test(url)) {
      import('@vercel/blob')
        .then(({ del }) => del(url, { token: config.blobToken }))
        .catch((e) => this.log.warn(`Could not delete ${url}: ${(e as Error).message}`));
    }
  }
}
