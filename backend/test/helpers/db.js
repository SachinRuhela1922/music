import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../../src/config/db.js';

let mongod;
export async function startDB() {
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri('musictest'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
}
export async function stopDB() {
  await disconnectDB();
  await mongod?.stop();
}
export async function clearDB() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}
