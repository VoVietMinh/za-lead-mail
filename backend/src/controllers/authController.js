const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'lead_extractor_secret_dev_2024';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

// Hardcoded admin account (seeded)
const ADMIN_USER = {
  id: 'admin-001',
  username: process.env.ADMIN_USERNAME || 'admin',
  password: process.env.ADMIN_PASSWORD || 'Admin@2024',
  role: 'admin',
  name: 'Administrator',
};

exports.login = (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  if (username !== ADMIN_USER.username || password !== ADMIN_USER.password) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const payload = { id: ADMIN_USER.id, username: ADMIN_USER.username, role: ADMIN_USER.role, name: ADMIN_USER.name };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

  res.json({
    token,
    user: { id: ADMIN_USER.id, username: ADMIN_USER.username, name: ADMIN_USER.name, role: ADMIN_USER.role },
    expiresIn: JWT_EXPIRES_IN,
  });
};

exports.me = (req, res) => {
  res.json({ user: req.user });
};
