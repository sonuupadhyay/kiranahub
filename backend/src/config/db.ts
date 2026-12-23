import dns from 'dns';
import mongoose, { ClientSession } from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

let supportsTransactions = false;

export async function connectDB(uri = env.MONGO_URI): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);
  // Prefer reliable public DNS resolvers & IPv4 for Atlas SRV clusters on Windows networks
  if (uri.startsWith('mongodb+srv://')) {
    try {
      dns.setDefaultResultOrder('ipv4first');
      dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
    } catch {
      // ignore if restricted by environment
    }
  }
  const opts = {
    maxPoolSize: 50,
    minPoolSize: 5,
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    socketTimeoutMS: 45000,
    heartbeatFrequencyMS: 10000,
    family: 4,
  };

  let conn: typeof mongoose;
  try {
    conn = await mongoose.connect(uri, opts);
  } catch (err) {
    const msg = (err as Error)?.message || '';
    if (uri.startsWith('mongodb+srv://') && msg.includes('querySrv')) {
      dns.setServers(['8.8.8.8', '1.1.1.1']);
      conn = await mongoose.connect(uri, opts);
    } else {
      throw err;
    }
  }

  try {
    const admin = conn.connection.db?.admin();
    if (admin) {
      const status = await admin.command({ hello: 1 });
      supportsTransactions = Boolean(status?.setName);
    }
  } catch {
    supportsTransactions = false;
  }

  logger.info({ uri: uri.replace(/\/\/.*@/, '//***@'), supportsTransactions }, 'MongoDB connected');
  return conn;
}

export function isTransactionSupported(): boolean {
  return supportsTransactions;
}

/**
 * Executes fn inside a native MongoDB multi-document ACID transaction when
 * connected to a Replica Set, or passes null session on standalone dev MongoDB
 * so atomic findOneAndUpdate + compensating patterns operate seamlessly.
 */
export async function withTransactionOrFallback<T>(
  fn: (session: ClientSession | null) => Promise<T>
): Promise<T> {
  if (!supportsTransactions) {
    return fn(null);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
