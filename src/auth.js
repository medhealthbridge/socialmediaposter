import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { httpError } from './errors.js';
import { validTz } from './tz.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const SESSION_DAYS = 30;
// Guesses allowed per window, from one address and at one account from anywhere.
const LOGIN_LIMIT = { address: 5, account: 20, windowMs: 10 * 60e3 };
// Checked against when the email is unknown, so a miss takes as long as a wrong password.
let dummyHash;
const unknownUserHash = () => (dummyHash ??= hashPassword(randomBytes(12).toString('hex')));

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(pw, salt, 64).toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [, salt, hash] = stored.split('$');
  return timingSafeEqual(scryptSync(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

export function createAuth(db, { allowSignup = process.env.ALLOW_SIGNUP === '1' } = {}) {
  const publicUser = (u) => ({ id: u.id, email: u.email, tz: u.tz, is_admin: !!u.is_admin });
  /**
   * Count one attempt and say how many there have been in the current window. Stored in the database
   * because serverless instances share nothing else, and counted before the password is judged so that
   * parallel guesses cannot all slip in under the limit. The window is fixed: it does not stretch while
   * someone keeps trying, so a stranger cannot keep the owner locked out just by continuing.
   */
  const bump = async (key) => {
    const now = new Date();
    const row = await db.get(
      `INSERT INTO login_fails(key, n, locked_until) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         n = CASE WHEN login_fails.locked_until < ? THEN 1 ELSE login_fails.n + 1 END,
         locked_until = CASE WHEN login_fails.locked_until < ? THEN excluded.locked_until ELSE login_fails.locked_until END
       RETURNING n`,
      sha(`login|${key}`), new Date(now.getTime() + LOGIN_LIMIT.windowMs).toISOString(), now.toISOString(), now.toISOString());
    return Number(row.n);
  };
  const tooMany = () => httpError(429, 'too many attempts, try again in a few minutes');


  const auth = {
    userCount: async () => (await db.get('SELECT COUNT(*) AS n FROM users')).n,

    async createUser({ email, password, tz = 'UTC', isAdmin = false }) {
      email = String(email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'valid email required');
      if (String(password || '').length < 8) throw httpError(400, 'password must be at least 8 characters');
      if (!validTz(tz)) tz = 'UTC';
      if (await db.get('SELECT 1 FROM users WHERE email=?', email)) throw httpError(409, 'email already registered');
      const id = await db.insert('INSERT INTO users(email,password_hash,tz,is_admin) VALUES (?,?,?,?)', email, hashPassword(password), tz, isAdmin ? 1 : 0);
      return publicUser(await db.get('SELECT * FROM users WHERE id=?', id));
    },

    async signup(body) {
      const first = (await auth.userCount()) === 0;
      if (!first && !allowSignup) throw httpError(403, 'signup is closed; ask the admin for an account');
      const u = await auth.createUser({ ...body, isAdmin: first });
      if (first) { // adopt data from the single-user version
        await db.run('UPDATE accounts SET user_id=? WHERE user_id IS NULL', u.id);
        await db.run('UPDATE posts SET user_id=? WHERE user_id IS NULL', u.id);
      }
      return u;
    },

    async login({ email, password }, ip = '') {
      email = String(email || '').trim().toLowerCase();
      // From one address first, so a single noisy address cannot use up the account's allowance.
      if (await bump(`${email}|${ip}`) > LOGIN_LIMIT.address) throw tooMany();
      if (await bump(email) > LOGIN_LIMIT.account) throw tooMany();
      const u = await db.get('SELECT * FROM users WHERE email=?', email);
      const right = verifyPassword(String(password || ''), u ? u.password_hash : unknownUserHash());
      if (!u || !right) throw httpError(401, 'invalid email or password');
      await db.run('DELETE FROM login_fails WHERE key=?', sha(`login|${email}|${ip}`));
      const token = randomBytes(32).toString('hex');
      await db.run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)', sha(token), u.id, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString());
      return { token, user: publicUser(u), maxAge: SESSION_DAYS * 86400 };
    },

    async userFromToken(token) {
      if (!token) return null;
      const u = await db.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > ?', sha(token), new Date().toISOString());
      return u ? publicUser(u) : null;
    },

    logout: (token) => db.run('DELETE FROM sessions WHERE token_hash=?', sha(token || '')),
    async purgeExpired() {
      const now = new Date().toISOString();
      await db.run('DELETE FROM login_fails WHERE locked_until <= ?', now);
      return db.run('DELETE FROM sessions WHERE expires_at <= ?', now);
    },
    listUsers: async () => (await db.all('SELECT * FROM users ORDER BY id')).map(publicUser),
    deleteUser: (id) => db.run('DELETE FROM users WHERE id=? AND is_admin=0', id),
    async setTz(id, tz) {
      if (!validTz(tz)) throw httpError(400, 'invalid timezone');
      await db.run('UPDATE users SET tz=? WHERE id=?', tz, id);
    },
    async changePassword(id, oldPw, newPw) {
      const u = await db.get('SELECT * FROM users WHERE id=?', id);
      if (!verifyPassword(String(oldPw || ''), u.password_hash)) throw httpError(403, 'current password is wrong');
      if (String(newPw || '').length < 8) throw httpError(400, 'password must be at least 8 characters');
      await db.run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(newPw), id);
      await db.run('DELETE FROM sessions WHERE user_id=?', id);
    },
  };
  return auth;
}
