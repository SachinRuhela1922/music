import mongoose from 'mongoose';
import { searchKey } from '../utils/slug.js';

const { ObjectId } = mongoose.Schema.Types;

// ---- likes ----
const favoriteSchema = new mongoose.Schema(
  { user: { type: ObjectId, ref: 'User', required: true }, song: { type: ObjectId, ref: 'Song', required: true } },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'favorites' },
);
favoriteSchema.index({ user: 1, song: 1 }, { unique: true });
favoriteSchema.index({ user: 1, _id: -1 });
export const Favorite = mongoose.model('Favorite', favoriteSchema);

// ---- artist follows ----
const followSchema = new mongoose.Schema(
  { user: { type: ObjectId, ref: 'User', required: true }, artist: { type: ObjectId, ref: 'Artist', required: true } },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'artistFollows' },
);
followSchema.index({ user: 1, artist: 1 }, { unique: true });
export const ArtistFollow = mongoose.model('ArtistFollow', followSchema);

// ---- listening history ----
const historySchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    song: { type: ObjectId, ref: 'Song', required: true },
    artist: { type: ObjectId, ref: 'Artist' },
    listenedSeconds: { type: Number, default: 0 },
    counted: { type: Boolean, default: false }, // reached the play threshold
    playedAt: { type: Date, default: Date.now },
  },
  { collection: 'listeningHistory' },
);
historySchema.index({ user: 1, playedAt: -1 });
historySchema.index({ user: 1, song: 1, playedAt: -1 });
historySchema.index({ playedAt: -1 });
historySchema.index({ song: 1, playedAt: -1 });
export const ListeningHistory = mongoose.model('ListeningHistory', historySchema);

// ---- downloads (licence-checked grants) ----
const downloadSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    song: { type: ObjectId, ref: 'Song', required: true },
    count: { type: Number, default: 1 },
    lastDownloadedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'downloads' },
);
downloadSchema.index({ user: 1, song: 1 }, { unique: true });
downloadSchema.index({ createdAt: -1 });
export const Download = mongoose.model('Download', downloadSchema);

// ---- playlists ----
const playlistSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: String,
    description: { type: String, default: '', maxlength: 500 },
    owner: { type: ObjectId, ref: 'User', required: true },
    ownerName: String,
    isPublic: { type: Boolean, default: false },
    songs: {
      type: [{ song: { type: ObjectId, ref: 'Song', required: true }, addedAt: { type: Date, default: Date.now }, _id: false }],
      default: [],
      validate: [(v) => v.length <= 1000, 'A playlist can hold at most 1000 songs'],
    },
    songCount: { type: Number, default: 0 },
    coverImageUrl: { type: String, default: null },
  },
  { timestamps: true, collection: 'playlists' },
);
playlistSchema.pre('validate', function keys() {
  this.nameKey = searchKey(this.name);
  this.songCount = this.songs.length;
});
playlistSchema.index({ owner: 1, updatedAt: -1 });
playlistSchema.index({ isPublic: 1, songCount: -1, updatedAt: -1 });
playlistSchema.index({ isPublic: 1, nameKey: 1 });
playlistSchema.index({ nameKey: 1 });
playlistSchema.index({ name: 'text', description: 'text' });
playlistSchema.index({ 'songs.song': 1 });
export const Playlist = mongoose.model('Playlist', playlistSchema);
