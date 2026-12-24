import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlitePath = path.resolve(__dirname, '../data/hostel.db');

function quoteIdentifier(value) {
  return `\`${String(value).replace(/`/g, '``')}\``;
}

async function main() {
  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  const mysqlConnection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'hostel',
    charset: 'utf8mb4',
  });

  try {
    const sourceTables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all()
      .map((row) => row.name);

    await mysqlConnection.query('SET FOREIGN_KEY_CHECKS = 0');
    await mysqlConnection.beginTransaction();

    const totals = {};

    for (const table of sourceTables) {
      const [targetColumns] = await mysqlConnection.query(
        'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
        [process.env.MYSQL_DATABASE || 'hostel', table]
      );

      if (targetColumns.length === 0) {
        console.log(`Skipping ${table}: table does not exist in MySQL`);
        continue;
      }

      const allowed = new Set(targetColumns.map((row) => row.COLUMN_NAME));
      const sourceColumns = sqlite
        .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
        .all()
        .map((row) => row.name)
        .filter((name) => allowed.has(name));

      if (sourceColumns.length === 0) continue;

      await mysqlConnection.query(`TRUNCATE TABLE ${quoteIdentifier(table)}`);

      const rows = sqlite
        .prepare(
          `SELECT ${sourceColumns.map(quoteIdentifier).join(', ')} FROM ${quoteIdentifier(table)}`
        )
        .all();

      if (rows.length > 0) {
        const placeholders = `(${sourceColumns.map(() => '?').join(', ')})`;
        const sql = `INSERT INTO ${quoteIdentifier(table)} (${sourceColumns
          .map(quoteIdentifier)
          .join(', ')}) VALUES ${placeholders}`;

        for (const row of rows) {
          await mysqlConnection.execute(
            sql,
            sourceColumns.map((column) => row[column])
          );
        }
      }

      if (sourceColumns.includes('id') && allowed.has('id')) {
        const [[maxRow]] = await mysqlConnection.query(
          `SELECT MAX(id) AS max_id FROM ${quoteIdentifier(table)}`
        );
        if (maxRow && maxRow.max_id !== null) {
          await mysqlConnection.query(
            `ALTER TABLE ${quoteIdentifier(table)} AUTO_INCREMENT = ${Number(maxRow.max_id) + 1}`
          );
        }
      }

      totals[table] = rows.length;
      console.log(`Migrated ${table}: ${rows.length} rows`);
    }

    await mysqlConnection.commit();
    await mysqlConnection.query('SET FOREIGN_KEY_CHECKS = 1');

    console.log('\nMigration complete');
    console.log(totals);
    console.log(`Source tables processed: ${sourceTables.length}`);

    let mismatchCount = 0;
    console.log('\nRow count verification');
    for (const table of sourceTables) {
      const sourceCount = sqlite.prepare(
        `SELECT COUNT(*) AS c FROM ${quoteIdentifier(table)}`
      ).get().c;
      const [[targetCount]] = await mysqlConnection.query(
        `SELECT COUNT(*) AS c FROM ${quoteIdentifier(table)}`
      );
      const matches = sourceCount === Number(targetCount.c);
      if (!matches) mismatchCount += 1;
      console.log(`${table}: ${matches ? 'OK' : 'MISMATCH'} (${sourceCount}/${targetCount.c})`);
    }

    if (mismatchCount > 0) {
      throw new Error(`${mismatchCount} table row counts do not match`);
    }
  } catch (error) {
    await mysqlConnection.rollback();
    await mysqlConnection.query('SET FOREIGN_KEY_CHECKS = 1');
    throw error;
  } finally {
    sqlite.close();
    await mysqlConnection.end();
  }
}

main().catch((error) => {
  console.error('SQLite to MySQL migration failed:', error);
  process.exit(1);
});
