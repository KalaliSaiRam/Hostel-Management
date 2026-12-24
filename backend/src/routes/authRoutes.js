import { Router } from 'express';
import bcrypt from 'bcryptjs';
import db from '../db.js';
import { signToken, requireAuth } from '../auth.js';

const router = Router();

router.post('/login', (req, res) => {
  const { username, email, password, role } = req.body || {};
  const identifier = (username ?? email ?? '').trim();

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  if (role && !['admin', 'student'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role selected' });
  }

  let user = null;
  if (role === 'admin') {
    // Admin login is strictly username + password (no email login)
    user = db
      .prepare("SELECT * FROM users WHERE role = 'admin' AND LOWER(username) = LOWER(?)")
      .get(identifier);
  } else if (role === 'student') {
    // Student can log in with their Student ID (username) or registered email
    user = db
      .prepare(
        "SELECT * FROM users WHERE role = 'student' AND (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?))"
      )
      .get(identifier, identifier);
  } else {
    user = db
      .prepare(
        "SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR (role = 'student' AND LOWER(email) = LOWER(?))"
      )
      .get(identifier, identifier);
  }

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials for the selected role' });
  }
  if (!user.active) {
    return res.status(403).json({ error: 'Account is deactivated. Contact the hostel warden.' });
  }

  const token = signToken(user);
  let student = null;
  if (user.role === 'student') {
    student = db
      .prepare(
        `SELECT s.*, r.room_number, r.floor, r.capacity, b.name AS building_name
         FROM students s
         LEFT JOIN rooms r ON r.id = s.room_id
         LEFT JOIN buildings b ON b.id = r.building_id
         WHERE s.user_id = ?`
      )
      .get(user.id);
  }

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      name: user.name,
      phone: user.phone,
    },
    student,
  });
});

router.get('/me', requireAuth, (req, res) => {
  const user = db
    .prepare('SELECT id, username, email, role, name, phone, active, created_at FROM users WHERE id = ?')
    .get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  let student = null;
  if (user.role === 'student') {
    student = db
      .prepare(
        `SELECT s.*, r.room_number, r.floor, r.capacity, b.name AS building_name
         FROM students s
         LEFT JOIN rooms r ON r.id = s.room_id
         LEFT JOIN buildings b ON b.id = r.building_id
         WHERE s.user_id = ?`
      )
      .get(user.id);
  }

  res.json({ user, student });
});

export default router;
