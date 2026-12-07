import mongoose from 'mongoose';
import { searchKey, uniqueSlug } from '../utils/slug.js';

const albumSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    titleKey: { type: String, required: true },
    slug: { type: String, unique: true },
    artist: { type: mongoose.Schema.Types.ObjectId, ref: 'Artist', required: true },
    coverImageUrl: { type: String, default: null },
    releaseDate: { type: Date, default: null },
    genre: { type: String, default: null },
    songCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'albums' },
);

albumSchema.pre('validate', function setKeys() {
  this.titleKey = searchKey(this.title);
  if (!this.slug) this.slug = uniqueSlug(this.title);
});
albumSchema.index({ artist: 1, titleKey: 1 }, { unique: true }); // one album title per artist
albumSchema.index({ titleKey: 1 });
albumSchema.index({ title: 'text' });
albumSchema.index({ releaseDate: -1, _id: -1 });

export const Album = mongoose.model('Album', albumSchema);
