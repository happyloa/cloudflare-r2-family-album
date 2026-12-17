import { createHmac, timingSafeEqual } from 'node:crypto';
import { albumContext } from './album-context';

const TTL = 900;
const COOKIE = '__Host-album';
const PREFIX = 'session:';
type Session = { expires: number; proof: string; preview: string };

function sessionKey(request: Request) {
  const id = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-album=([a-f0-9-]{36})(?:;|$)/)?.[1];
  return id ? PREFIX + id : null;
}

function proof(secret: string, id: string) {
  return createHmac('sha256', secret).update(id).digest('hex');
}

function reply(body: object, id = '') {
  return Response.json(body, { headers: {
    'Cache-Control': 'private, no-store',
    'Set-Cookie': COOKIE + '=' + id + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + (id ? TTL : 0),
  } });
}

export async function startSession(request: Request) {
  const storage = albumContext.getStore()?.storage;
  const secret = process.env.ADMIN_ACCESS_TOKEN;
  if (!storage || !secret) throw new Error('Missing session storage or secret');
  const id = crypto.randomUUID();
  const token = 'session.' + crypto.randomUUID();
  const old = sessionKey(request);
  if (old) await storage.delete(old);
  await storage.put(PREFIX + id, {
    expires: Date.now() + TTL * 1000, proof: proof(secret, id + token), preview: proof(secret, id),
  });
  return reply({ ok: true, token }, id);
}

export async function validSession(request: Request, token: string, secret: string) {
  const key = sessionKey(request);
  if (!key) return false;
  const session = await albumContext.getStore()?.storage.get<Session>(key);
  if (!session || session.expires <= Date.now()) return false;
  const id = key.slice(PREFIX.length);
  if (!token) return timingSafeEqual(Buffer.from(proof(secret, id)), Buffer.from(session.preview));
  const actual = proof(secret, id + token);
  return timingSafeEqual(Buffer.from(actual), Buffer.from(session.proof));
}

export async function endSession(request: Request) {
  const key = sessionKey(request);
  if (key) await albumContext.getStore()?.storage.delete(key);
  return reply({ ok: true });
}

export async function pruneSessions(storage: DurableObjectStorage) {
  const entries = await storage.list<Session>({ prefix: PREFIX, limit: 512 });
  const expired = [...entries].filter(([, value]) => value.expires <= Date.now()).map(([key]) => key);
  for (let i = 0; i < expired.length; i += 100) await storage.delete(expired.slice(i, i + 100));
}
