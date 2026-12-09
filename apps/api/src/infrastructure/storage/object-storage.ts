import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { ENV, type Env } from '../../env/env.js';

export interface PresignedUpload {
  url: string;
  method: 'PUT';
  /** Headers the client must send exactly as given (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: string;
}

export interface StoredObjectInfo {
  sizeBytes: number;
  contentType: string | undefined;
}

/**
 * Private object storage for sensitive files (KYC documents). Clients never get
 * permanent URLs: uploads and downloads use short-lived presigned URLs.
 */
@Injectable()
export class ObjectStorage {
  private readonly internal: S3Client;
  /** Signs URLs against the host phones/browsers can reach (may differ from the internal one). */
  private readonly publicSigner: S3Client;

  constructor(@Inject(ENV) private readonly env: Env) {
    const base = {
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? { credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } }
        : {}),
    };
    this.internal = new S3Client({ ...base, ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}) });
    const publicEndpoint = env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT;
    this.publicSigner = new S3Client({ ...base, ...(publicEndpoint ? { endpoint: publicEndpoint } : {}) });
  }

  get kycBucket(): string {
    return this.env.S3_BUCKET_KYC;
  }

  async presignUpload(input: {
    bucket: string;
    key: string;
    contentType: string;
    sizeBytes: number;
    expiresInSec?: number;
  }): Promise<PresignedUpload> {
    const expiresIn = input.expiresInSec ?? 300;
    const sse = this.env.S3_SSE === 'none' ? undefined : this.env.S3_SSE;
    const url = await getSignedUrl(
      this.publicSigner,
      new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.key,
        ContentType: input.contentType,
        ContentLength: input.sizeBytes,
        ...(sse ? { ServerSideEncryption: sse } : {}),
      }),
      {
        expiresIn,
        // Signing these headers makes S3 reject uploads of another type or size.
        signableHeaders: new Set(['content-type', 'content-length']),
      },
    );
    return {
      url,
      method: 'PUT',
      headers: {
        'Content-Type': input.contentType,
        ...(sse ? { 'x-amz-server-side-encryption': sse } : {}),
      },
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  presignDownload(input: { bucket: string; key: string; expiresInSec?: number; filename?: string }): Promise<string> {
    return getSignedUrl(
      this.publicSigner,
      new GetObjectCommand({
        Bucket: input.bucket,
        Key: input.key,
        ResponseContentDisposition: `inline${input.filename ? `; filename="${input.filename}"` : ''}`,
      }),
      { expiresIn: input.expiresInSec ?? 300 },
    );
  }

  async head(bucket: string, key: string): Promise<StoredObjectInfo | null> {
    try {
      const res = await this.internal.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { sizeBytes: res.ContentLength ?? 0, contentType: res.ContentType };
    } catch (e) {
      if (e instanceof NotFound || (e as { name?: string }).name === 'NotFound') return null;
      throw e;
    }
  }

  /** Reads the first bytes of an object (file-signature sniffing). */
  async readPrefix(bucket: string, key: string, bytes = 16): Promise<Buffer> {
    const res = await this.internal.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    const data = await res.Body?.transformToByteArray();
    return Buffer.from(data ?? []);
  }

  async delete(bucket: string, key: string): Promise<void> {
    await this.internal.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
}

@Global()
@Module({ providers: [ObjectStorage], exports: [ObjectStorage] })
export class StorageModule {}

/** Allowed KYC file types, verified by their magic bytes (never trust the declared type). */
export const KYC_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export type KycContentType = (typeof KYC_CONTENT_TYPES)[number];

export function sniffContentType(prefix: Buffer): KycContentType | null {
  if (prefix.length >= 3 && prefix[0] === 0xff && prefix[1] === 0xd8 && prefix[2] === 0xff) return 'image/jpeg';
  if (prefix.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (prefix.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
