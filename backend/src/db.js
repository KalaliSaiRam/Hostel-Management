import 'dotenv/config';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rpc = require('sync-rpc');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let urlConfig = null;
if (process.env.DATABASE_URL) {
  try {
    const databaseUrl = new URL(process.env.DATABASE_URL);
    const sslMode = (databaseUrl.searchParams.get('ssl-mode') || '').toUpperCase();
    urlConfig = {
      host: databaseUrl.hostname,
      port: Number(databaseUrl.port || 3306),
      user: decodeURIComponent(databaseUrl.username),
      password: decodeURIComponent(databaseUrl.password),
      database: decodeURIComponent(databaseUrl.pathname.replace(/^\//, '')),
      ssl: sslMode === 'REQUIRED' || sslMode === 'VERIFY_IDENTITY'
        ? {
            rejectUnauthorized:
              String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || 'false').toLowerCase() !== 'false',
          }
        : undefined,
    };
  } catch (error) {
    throw new Error(`Invalid DATABASE_URL: ${error.message}`);
  }
}

const mysqlSslEnabled =
  String(process.env.MYSQL_SSL || '').toLowerCase() === 'true' ||
  Boolean((urlConfig?.host || process.env.MYSQL_HOST) && (urlConfig?.host || process.env.MYSQL_HOST) !== 'localhost');

const connection = rpc(path.join(__dirname, 'mysql-worker.cjs'), {
  host: urlConfig?.host || process.env.MYSQL_HOST || 'localhost',
  port: urlConfig?.port || Number(process.env.MYSQL_PORT || 3306),
  user: urlConfig?.user || process.env.MYSQL_USER || 'root',
  password: urlConfig?.password ?? process.env.MYSQL_PASSWORD ?? '',
  database: urlConfig?.database || process.env.MYSQL_DATABASE || 'hostel',
  charset: 'utf8mb4',
  timezone: 'Z',
  ssl: urlConfig?.ssl || (mysqlSslEnabled
    ? {
        rejectUnauthorized:
          String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || 'false').toLowerCase() !== 'false',
      }
    : undefined),
});

function normalizeParams(params) {
  if (params.length === 1 && Array.isArray(params[0])) return params[0].map((value) => value ?? null);
  return params.map((value) => value ?? null);
}

function getResult(result) {
  if (!Array.isArray(result)) {
    return {
      lastInsertRowid: result?.insertId ? Number(result.insertId) : 0,
      changes: Number(result?.affectedRows || 0),
      affectedRows: Number(result?.affectedRows || 0),
    };
  }
  return result;
}

const db = {
  prepare(sql) {
    return {
      get(...params) {
        const result = connection({ type: 'exec', sql, values: normalizeParams(params) });
        return Array.isArray(result) ? (result[0] || undefined) : getResult(result);
      },
      all(...params) {
        const result = connection({ type: 'exec', sql, values: normalizeParams(params) });
        return Array.isArray(result) ? result : [];
      },
      run(...params) {
        return getResult(connection({ type: 'exec', sql, values: normalizeParams(params) }));
      },
    };
  },
  exec(sql) {
    const statements = String(sql)
      .split(/;\s*(?:\r?\n|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) connection({ type: 'exec', sql: statement, values: [] });
  },
};

export function withTransaction(fn) {
  connection({ type: 'exec', sql: 'START TRANSACTION', values: [] });
  try {
    const result = fn();
    connection({ type: 'exec', sql: 'COMMIT', values: [] });
    return result;
  } catch (err) {
    connection({ type: 'exec', sql: 'ROLLBACK', values: [] });
    throw err;
  }
}

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(255) UNIQUE,
      email VARCHAR(255) UNIQUE,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) NOT NULL,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(50),
      active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS buildings (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(255) NOT NULL UNIQUE,
      block_type VARCHAR(20) NOT NULL DEFAULT 'boys',
      total_floors INTEGER NOT NULL DEFAULT 3,
      description TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      building_id INTEGER NOT NULL,
      floor INTEGER NOT NULL,
      room_number VARCHAR(50) NOT NULL UNIQUE,
      capacity INTEGER NOT NULL,
      monthly_fee INTEGER NOT NULL DEFAULT 6500,
      status VARCHAR(20) NOT NULL DEFAULT 'available',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      student_code VARCHAR(50) NOT NULL UNIQUE,
      branch VARCHAR(255) NOT NULL,
      year INTEGER NOT NULL,
      gender VARCHAR(20) NOT NULL DEFAULT 'male',
      guardian_name VARCHAR(255),
      guardian_phone VARCHAR(50),
      address TEXT,
      room_id INTEGER,
      bed_number INTEGER,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS room_allocations (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      room_id INTEGER NOT NULL,
      bed_number INTEGER NOT NULL,
      allocated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      vacated_at DATETIME,
      notes TEXT,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS fee_invoices (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      title VARCHAR(255) NOT NULL,
      amount INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      gateway_order_id VARCHAR(255) UNIQUE,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      paid_at TEXT,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      invoice_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      method VARCHAR(30) NOT NULL,
      transaction_ref VARCHAR(255) NOT NULL UNIQUE,
      gateway_order_id VARCHAR(255),
      gateway_payment_id VARCHAR(255) UNIQUE,
      gateway_signature TEXT,
      receipt_number VARCHAR(255) NOT NULL UNIQUE,
      verified TINYINT NOT NULL DEFAULT 0,
      paid_at TEXT NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES fee_invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      user_id INTEGER,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      type VARCHAR(30) NOT NULL DEFAULT 'general',
      is_read TINYINT NOT NULL DEFAULT 0,
      invoice_id INTEGER,
      reminder_stage VARCHAR(50),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (invoice_id) REFERENCES fee_invoices(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      category VARCHAR(30) NOT NULL,
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      priority VARCHAR(20) NOT NULL DEFAULT 'medium',
      status VARCHAR(20) NOT NULL DEFAULT 'open',
      assigned_to VARCHAR(255),
      admin_notes TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      resolved_at TEXT,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS visitors (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      visitor_name VARCHAR(255) NOT NULL,
      visitor_phone VARCHAR(50) NOT NULL,
      relation VARCHAR(100) NOT NULL,
      purpose TEXT NOT NULL,
      entry_time TEXT NOT NULL,
      exit_time TEXT,
      recorded_by INTEGER,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      request_type VARCHAR(20) NOT NULL DEFAULT 'leave',
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      out_time TEXT,
      in_time TEXT,
      actual_out_at TEXT,
      actual_in_at TEXT,
      reason TEXT NOT NULL,
      destination TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      admin_remarks TEXT,
      reviewed_by INTEGER,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TEXT,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      category VARCHAR(30) NOT NULL,
      title VARCHAR(255) NOT NULL,
      amount INTEGER NOT NULL,
      expense_date TEXT NOT NULL,
      notes TEXT,
      recorded_by INTEGER,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS mess_menu (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      day_of_week VARCHAR(20) NOT NULL UNIQUE,
      breakfast TEXT NOT NULL,
      lunch TEXT NOT NULL,
      snacks TEXT NOT NULL,
      dinner TEXT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS mess_feedback (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      meal_type VARCHAR(20) NOT NULL,
      rating INTEGER NOT NULL,
      comment TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS notification_reads (
      notification_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (notification_id, user_id),
      FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS email_logs (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      sender_email VARCHAR(255) NOT NULL DEFAULT 'ramcharangoud045@gmail.com',
      recipient_email VARCHAR(255) NOT NULL,
      recipient_name VARCHAR(255),
      subject VARCHAR(255) NOT NULL,
      body TEXT NOT NULL,
      category VARCHAR(30) NOT NULL DEFAULT 'general',
      status VARCHAR(30) NOT NULL DEFAULT 'queued_local',
      error_message TEXT,
      sent_at TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS gate_logs (
      id INTEGER PRIMARY KEY AUTO_INCREMENT,
      student_id INTEGER NOT NULL,
      direction VARCHAR(10) NOT NULL,
      reason TEXT,
      recorded_at TEXT NOT NULL,
      recorded_by INTEGER,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  db.exec(`
    ALTER TABLE fee_invoices MODIFY paid_at TEXT NULL;
    ALTER TABLE payments MODIFY paid_at TEXT NOT NULL;
    ALTER TABLE complaints MODIFY resolved_at TEXT NULL;
    ALTER TABLE visitors MODIFY entry_time TEXT NOT NULL;
    ALTER TABLE visitors MODIFY exit_time TEXT NULL;
    ALTER TABLE leave_requests MODIFY actual_out_at TEXT NULL;
    ALTER TABLE leave_requests MODIFY actual_in_at TEXT NULL;
    ALTER TABLE leave_requests MODIFY reviewed_at TEXT NULL;
    ALTER TABLE email_logs MODIFY sent_at TEXT NOT NULL;
  `);

  const phoneIndexExists = db
    .prepare("SHOW INDEX FROM users WHERE Key_name = 'uq_users_phone'")
    .all()
    .length > 0;
  if (!phoneIndexExists) {
    const duplicatePhone = db
      .prepare(
        "SELECT phone FROM users WHERE phone IS NOT NULL AND phone <> '' GROUP BY phone HAVING COUNT(*) > 1 LIMIT 1"
      )
      .get();
    if (!duplicatePhone) {
      db.exec('ALTER TABLE users ADD UNIQUE INDEX uq_users_phone (phone)');
    }
  }
}

export default db;
