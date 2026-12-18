const express = require('express');
const cors = require('cors');
require('dotenv').config();
const authRoutes = require('./routes/auth');
const institutionRoutes = require('./routes/institutions');
const complaintRoutes = require('./routes/complaints');
const notificationRoutes = require('./routes/notifications');
const dashboardRoutes = require('./routes/dashboard');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to a value of at least 32 characters.');
}

const app = express();
const port = process.env.PORT || 5002;
const host = process.env.HOST || '127.0.0.1';

app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5174' }));
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/institutions', institutionRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ message: 'Request body must be valid JSON.' });
  }
  console.error(err);
  return res.status(500).json({ message: 'Internal server error.' });
});

if (require.main === module) {
  const { startSlaScheduler } = require('./services/slaScheduler');
  startSlaScheduler();
  app.listen(port, host, () => {
    console.log(`AICTE complaints API listening on port ${port}`);
  });
}

module.exports = app;
