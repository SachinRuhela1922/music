import { v2 as cloudinary } from 'cloudinary';

// One provider object per Cloudinary account. Credentials are passed on every call,
// so the SDK's global config is never used and the accounts can never mix.

function isTransient(err) {
  const code = err?.http_code ?? err?.error?.http_code;
  if (!code) return true; // network / timeout
  return code >= 500 || code === 420 || code === 429;
}

function normalizeError(err) {
  const e = err?.error ?? err;
  const status = e?.http_code;
  const out = new Error(e?.message || 'Storage provider error');
  out.httpCode = status;
  out.transient = isTransient(e);
  out.authError = status === 401 || status === 403;
  return out;
}

function normalizeUsage(u) {
  return {
    plan: u.plan ?? null,
    reportedAt: u.last_updated ? new Date(u.last_updated) : null,
    storageBytes: u.storage?.usage ?? null,
    bandwidthBytes: u.bandwidth?.usage ?? null,
    creditsUsed: u.credits?.usage ?? null,
    creditsLimit: u.credits?.limit ?? null,
    creditsUsedPercent: u.credits?.used_percent ?? null,
    resources: u.resources ?? null,
    maxFileBytes: u.media_limits?.video_max_size_bytes ?? u.media_limits?.video_max_size ?? null, // audio counts as "video" in Cloudinary
  };
}

export function createCloudinaryProvider(account) {
  const creds = { cloud_name: account.cloudName, api_key: account.apiKey, api_secret: account.apiSecret, secure: true };

  return {
    id: account.id,
    provider: 'cloudinary',
    label: account.label,
    bucketName: account.cloudName,
    priority: account.priority,
    thresholdPercent: account.thresholdPercent,
    capacityBytes: account.capacityBytes,

    async ping() {
      try {
        await cloudinary.api.ping(creds);
      } catch (err) {
        throw normalizeError(err);
      }
    },

    async usage() {
      try {
        return normalizeUsage(await cloudinary.api.usage(creds));
      } catch (err) {
        throw normalizeError(err);
      }
    },

    // Chunked upload: works for small and large files alike.
    upload(filePath, { publicId, folder, resourceType = 'video', deliveryType = 'upload' }) {
      return new Promise((resolve, reject) => {
        cloudinary.uploader.upload_large(
          filePath,
          {
            ...creds,
            resource_type: resourceType,
            type: deliveryType,
            folder,
            public_id: publicId,
            overwrite: false,
            unique_filename: false,
            chunk_size: 20 * 1024 * 1024,
            timeout: 10 * 60 * 1000,
          },
          (err, res) => {
            if (err || !res || res.error) return reject(normalizeError(err || res?.error || new Error('Empty response')));
            resolve({
              objectKey: res.public_id,
              publicUrl: res.secure_url,
              bytes: res.bytes,
              format: res.format,
              duration: res.duration ?? null,
              bitrate: res.bit_rate ?? res.audio?.bit_rate ?? null,
              resourceType: res.resource_type,
              deliveryType: res.type,
              version: res.version,
            });
          },
        );
      });
    },

    async destroy(objectKey, { resourceType = 'video', deliveryType = 'upload' } = {}) {
      let res;
      try {
        res = await cloudinary.uploader.destroy(objectKey, { ...creds, resource_type: resourceType, type: deliveryType, invalidate: true });
      } catch (err) {
        throw normalizeError(err);
      }
      // "not found" means it is already gone: deletion is idempotent.
      if (res?.result !== 'ok' && res?.result !== 'not found') {
        const e = new Error(`Delete returned "${res?.result}"`);
        e.transient = true;
        throw e;
      }
      return res.result;
    },

    url(objectKey, { resourceType = 'video', deliveryType = 'upload', format } = {}) {
      return cloudinary.url(objectKey, {
        ...creds,
        resource_type: resourceType,
        type: deliveryType,
        format,
        sign_url: deliveryType !== 'upload',
      });
    },
  };
}
