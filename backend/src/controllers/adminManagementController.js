import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { Admin } from '../models/Admin.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { audit } from '../services/audit.js';
import { revokeAllFor } from '../services/auth/sessionService.js';
import { dbState } from '../config/db.js';
import { Song } from '../models/Song.js';
import { Artist } from '../models/Artist.js';
import { Album } from '../models/Album.js';
import { Playlist, Download, ListeningHistory } from '../models/Library.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { UploadHistory } from '../models/UploadHistory.js';

export async function listAdmins(_req, res) {
  const admins = await Admin.find().sort({ createdAt: 1 }).limit(500);
  res.json({ items: admins.map((a) => a.toPublic()) });
}

export async function createAdmin(req, res) {
  const { name, email, password, role } = req.valid.body;
  if (await Admin.exists({ email })) throw ApiError.conflict('An admin with this email already exists', { code: 'EMAIL_TAKEN' });
  const admin = await Admin.create({
    name,
    email,
    role,
    passwordHash: await bcrypt.hash(password, env.BCRYPT_ROUNDS),
    createdBy: req.admin._id,
  });
  await audit(req, { action: 'admin.create', targetType: 'admin', targetId: admin._id, metadata: { email, role } });
  res.status(201).json({ admin: admin.toPublic() });
}

export async function updateAdmin(req, res) {
  const { id } = req.valid.params;
  const changes = req.valid.body;
  const target = await Admin.findById(id);
  if (!target) throw ApiError.notFound('Admin not found');

  const isSelf = target._id.equals(req.admin._id);
  if (isSelf && (changes.role && changes.role !== target.role)) throw ApiError.badRequest('You cannot change your own role');
  if (isSelf && changes.status === 'disabled') throw ApiError.badRequest('You cannot disable your own account');

  const losesSuper =
    target.role === 'super_admin' &&
    target.status === 'active' &&
    ((changes.role && changes.role !== 'super_admin') || changes.status === 'disabled');
  if (losesSuper) {
    const others = await Admin.countDocuments({ role: 'super_admin', status: 'active', _id: { $ne: target._id } });
    if (others === 0) throw ApiError.badRequest('At least one active Super Admin must remain');
  }

  const before = { name: target.name, role: target.role, status: target.status };
  Object.assign(target, changes);
  await target.save();

  // Role or status change takes effect immediately: end their sessions.
  if ((changes.role && changes.role !== before.role) || (changes.status && changes.status !== before.status)) {
    await revokeAllFor('admin', target._id, 'admin_updated');
  }
  await audit(req, { action: 'admin.update', targetType: 'admin', targetId: target._id, metadata: { before, after: changes } });
  res.json({ admin: target.toPublic() });
}

export async function overview(_req, res) {
  // Phase 1 only has users and admins. Catalogue/storage metrics are added in Phases 2–3.
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [totalUsers, newUsers30d, activeUsers30d, totalAdmins, adminsByRole] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ createdAt: { $gte: since } }),
    User.countDocuments({ lastActiveAt: { $gte: since } }),
    Admin.countDocuments(),
    Admin.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
  ]);
  const [songs, published, artists, albums, playlists, plays, downloads, storage, uploads, failedUploads, plays30d] = await Promise.all([
    Song.countDocuments(), Song.countDocuments({ isPublished: true }), Artist.countDocuments(), Album.countDocuments(), Playlist.countDocuments(),
    Song.aggregate([{ $group: { _id: null, n: { $sum: '$playCount' } } }]), Download.aggregate([{ $group: { _id: null, n: { $sum: '$count' } } }]),
    MediaAsset.aggregate([{ $match: { status: 'stored' } }, { $group: { _id: null, bytes: { $sum: '$fileSize' }, files: { $sum: 1 } } }]),
    UploadHistory.countDocuments({ status: 'success' }), UploadHistory.countDocuments({ status: 'failed' }),
    ListeningHistory.countDocuments({ counted: true, playedAt: { $gte: since } }),
  ]);
  res.json({
    catalog: { songs, published, artists, albums, playlists },
    activity: { totalPlays: plays[0]?.n ?? 0, playsLast30Days: plays30d, totalDownloads: downloads[0]?.n ?? 0, uploads, failedUploads },
    storage: { files: storage[0]?.files ?? 0, bytes: storage[0]?.bytes ?? 0 },
    users: { total: totalUsers, newLast30Days: newUsers30d, activeLast30Days: activeUsers30d },
    admins: { total: totalAdmins, byRole: Object.fromEntries(adminsByRole.map((r) => [r._id, r.count])) },
    system: { database: dbState(), mongoose: mongoose.version, generatedAt: new Date() },
  });
}

export async function listAuditLogs(req, res) {
  const { limit, cursor } = req.valid.query;
  const filter = cursor ? { _id: { $lt: cursor } } : {};
  const items = await AuditLog.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = items.length > limit;
  if (hasMore) items.pop();
  res.json({ items, nextCursor: hasMore ? items[items.length - 1]._id : null });
}
