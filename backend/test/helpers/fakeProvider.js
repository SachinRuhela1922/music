// In-memory stand-in for a Cloudinary account, with failure switches for tests.
export function fakeProvider(n, overrides = {}) {
  const objects = new Map();
  const p = {
    id: `cloudinary-${n}`,
    provider: 'cloudinary',
    label: `Account ${n}`,
    bucketName: `cloud${n}`,
    priority: n,
    thresholdPercent: 85,
    capacityBytes: null,
    objects,
    calls: { upload: 0, destroy: 0 },
    failUpload: null, // Error to throw
    failDestroy: null,
    failPing: null,
    usageValue: { plan: 'Free', reportedAt: new Date(), storageBytes: 0, bandwidthBytes: 0, creditsUsed: 0, creditsLimit: 25, creditsUsedPercent: 1, resources: 0, maxFileBytes: 100 * 1024 * 1024 },
    async ping() { if (p.failPing) throw p.failPing; },
    async usage() { if (p.failPing) throw p.failPing; return p.usageValue; },
    async upload(_path, { publicId, folder, resourceType = 'video' }) {
      p.calls.upload++;
      if (p.failUpload) throw p.failUpload;
      const key = `${folder}/${publicId}`;
      objects.set(key, true);
      if (resourceType === 'image') return { objectKey: key, publicUrl: `https://res.cloudinary.com/${p.bucketName}/image/upload/v1/${key}.jpg`, bytes: 900, format: 'jpg', resourceType: 'image', deliveryType: 'upload' };
      return { objectKey: key, publicUrl: `https://cdn.test/${p.bucketName}/${key}.mp3`, bytes: 1234, format: 'mp3', duration: p.duration ?? 200, bitrate: 128000, resourceType: 'video', deliveryType: 'upload' };
    },
    async destroy(key) {
      p.calls.destroy++;
      if (p.failDestroy) throw p.failDestroy;
      return objects.delete(key) ? 'ok' : 'not found';
    },
    url: (key) => `https://cdn.test/${p.bucketName}/${key}`,
    ...overrides,
  };
  return p;
}

export const transientError = () => Object.assign(new Error('Service unavailable'), { transient: true, httpCode: 503 });
export const authError = () => Object.assign(new Error('Invalid API key'), { transient: false, authError: true, httpCode: 401 });
