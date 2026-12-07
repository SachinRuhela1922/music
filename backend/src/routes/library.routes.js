import { Router } from 'express';
import * as c from '../controllers/libraryController.js';
import { optionalUser, requireUser } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { cursorIdQuery, playlistAddSchema, playlistCreateSchema, playlistOrderSchema, playlistUpdateSchema } from '../validators/songs.js';

export const meRoutes = Router();
meRoutes.use(requireUser);
meRoutes.get('/favorites', validate({ query: cursorIdQuery }), c.listFavorites);
meRoutes.put('/favorites/:songId', c.likeSong);
meRoutes.delete('/favorites/:songId', c.unlikeSong);
meRoutes.post('/plays', c.recordPlay);
meRoutes.get('/recently-played', c.recentlyPlayed);
meRoutes.get('/history', validate({ query: cursorIdQuery }), c.history);
meRoutes.delete('/history', c.clearHistory);
meRoutes.get('/following', c.following);
meRoutes.get('/downloads', c.downloads);
meRoutes.get('/playlists', c.myPlaylists);

export const playlistRoutes = Router();
playlistRoutes.get('/', c.publicPlaylists);
playlistRoutes.get('/:id', optionalUser, c.getPlaylist);
playlistRoutes.use(requireUser);
playlistRoutes.post('/', validate({ body: playlistCreateSchema }), c.createPlaylist);
playlistRoutes.patch('/:id', validate({ body: playlistUpdateSchema }), c.updatePlaylist);
playlistRoutes.delete('/:id', c.deletePlaylist);
playlistRoutes.post('/:id/songs', validate({ body: playlistAddSchema }), c.addToPlaylist);
playlistRoutes.delete('/:id/songs/:songId', c.removeFromPlaylist);
playlistRoutes.put('/:id/order', validate({ body: playlistOrderSchema }), c.reorderPlaylist);
