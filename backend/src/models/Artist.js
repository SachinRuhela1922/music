import mongoose from 'mongoose';
import { searchKey, uniqueSlug } from '../utils/slug.js';

const artistSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    nameKey: { type: String, required: true, unique: true }, // one artist per name
    slug: { type: String, unique: true },
    bio: { type: String, default: '', maxlength: 2000 },
    imageUrl: { type: String, default: null },
    imageFromSong: { type: Boolean, default: true }, // false once an admin sets an image
    songCount: { type: Number, default: 0 },
    followerCount: { type: Number, default: 0 },
    totalPlays: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'artists' },
);

artistSchema.pre('validate', function setKeys() {
  this.nameKey = searchKey(this.name);
  if (!this.slug) this.slug = uniqueSlug(this.name);
});
artistSchema.index({ name: 'text' });
artistSchema.index({ followerCount: -1, totalPlays: -1 });

export const Artist = mongoose.model('Artist', artistSchema);
