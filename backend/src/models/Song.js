import mongoose from 'mongoose';
import { searchKey, uniqueSlug } from '../utils/slug.js';

const songSchema = new mongoose.Schema(
  {
    songName: { type: String, required: true, trim: true, maxlength: 200 },
    nameKey: { type: String, required: true },
    slug: { type: String, unique: true },
    artist: { type: mongoose.Schema.Types.ObjectId, ref: 'Artist', required: true },
    artistName: { type: String, required: true }, // denormalised for lists & search
    album: { type: mongoose.Schema.Types.ObjectId, ref: 'Album', default: null },
    albumTitle: { type: String, default: null },
    genre: { type: String, default: null, trim: true, maxlength: 60 },
    language: { type: String, default: null, trim: true, maxlength: 40 },
    releaseDate: { type: Date, default: null },
    duration: { type: Number, default: 0 }, // seconds
    lyrics: { type: String, default: '', maxlength: 20000 },
    description: { type: String, default: '', maxlength: 2000 },

    coverImageUrl: { type: String, default: null },
    coverAsset: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAsset', default: null },

    // Permanent storage mapping of the audio file (copied from its MediaAsset).
    audioAsset: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAsset', required: true },
    audioUrl: { type: String, required: true },
    storageProvider: { type: String, required: true },
    storageAccountId: { type: String, required: true },
    bucketName: { type: String, required: true },
    objectKey: { type: String, required: true },
    deliveryType: { type: String, default: 'upload' },
    fileSize: Number,
    format: String,
    bitrate: Number,

    isPublished: { type: Boolean, default: false },
    // Offline download enabled by default for all uploaded songs.
    allowDownload: { type: Boolean, default: true },
    playCount: { type: Number, default: 0 },
    likeCount: { type: Number, default: 0 },
    downloadCount: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true, collection: 'songs' },
);

songSchema.pre('validate', function setKeys() {
  this.nameKey = searchKey(this.songName);
  if (!this.slug) this.slug = uniqueSlug(this.songName);
});

songSchema.index({ audioAsset: 1 }, { unique: true }); // one song per stored file
songSchema.index({ isPublished: 1, _id: -1 }); // newest, cursor pagination
songSchema.index({ isPublished: 1, playCount: -1, _id: -1 }); // trending
songSchema.index({ isPublished: 1, nameKey: 1 }); // prefix suggestions
songSchema.index({ nameKey: 1 }); // same-name check before upload
songSchema.index({ artist: 1, isPublished: 1, playCount: -1 });
songSchema.index({ album: 1, isPublished: 1 });
songSchema.index({ isPublished: 1, genre: 1, _id: -1 });
songSchema.index({ isPublished: 1, language: 1, _id: -1 });
songSchema.index(
  { songName: 'text', artistName: 'text', albumTitle: 'text', genre: 'text', language: 'text' },
  {
    weights: { songName: 10, artistName: 6, albumTitle: 4, genre: 2, language: 2 },
    name: 'song_text',
    // Our "language" field is the song's language, NOT MongoDB's per-document text language override.
    language_override: 'textSearchLanguage',
    default_language: 'none', // no stemming: works for mixed Hindi/English titles
  },
);

export const Song = mongoose.model('Song', songSchema);
