import { Router } from 'express';
import * as c from '../controllers/catalogController.js';
import { optionalUser, requireUser } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { listQuery } from '../validators/songs.js';

// Public catalogue. Signed-in users get personalised fields (liked, following, recent).
const r = Router();
r.use(optionalUser);
r.get('/home', c.home);
r.get('/songs', validate({ query: listQuery }), c.listSongs);
r.get('/songs/:id', c.getSong);
r.get('/songs/:id/stream', requireUser, c.streamSong);
r.post('/songs/:id/download', requireUser, c.downloadSong);
r.get('/search', c.search);
r.get('/search/suggest', c.suggest);
r.get('/recommendations', c.recommendations);
r.get('/genres', c.genres);
r.get('/albums', validate({ query: listQuery }), c.listAlbums);
r.get('/albums/:id', c.getAlbum);
r.get('/artists', validate({ query: listQuery }), c.listArtists);
r.get('/artists/:id', c.getArtist);
r.put('/artists/:id/follow', requireUser, c.followArtist);
r.delete('/artists/:id/follow', requireUser, c.followArtist);
export default r;
