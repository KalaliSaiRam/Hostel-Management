const mysql = require('mysql2/promise');

module.exports = async function createMySqlWorker(config) {
  const pool = await mysql.createPool({
    ...config,
    allowPublicKeyRetrieval: true,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
  });

  await pool.query('SELECT 1');

  return async function handleQuery(message) {
    if (message.type === 'exec') {
      const [result] = await pool.query(message.sql, message.values || []);
      return result;
    }
    if (message.type === 'end') {
      await pool.end();
      return null;
    }
    const [result] = await pool.query(message.sql, message.values || []);
    return result;
  };
};
