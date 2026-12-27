import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const databasePath = resolve(process.env.DATABASE_PATH || 'data/akuna.sqlite')
mkdirSync(dirname(databasePath), { recursive: true })

export const db = new Database(databasePath)

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    image TEXT NOT NULL,
    price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    preferred_date TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS enquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    consented_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery_address TEXT NOT NULL,
    delivery_method TEXT NOT NULL DEFAULT 'accra_delivery',
    delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
    total_minor INTEGER NOT NULL CHECK (total_minor > 0),
    currency TEXT NOT NULL DEFAULT 'GHS',
    status TEXT NOT NULL DEFAULT 'pending_payment',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    unit_price_minor INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0)
  );
`)

const orderColumns = new Set(db.pragma('table_info(orders)').map(({ name }) => name))
if (!orderColumns.has('delivery_method')) {
  db.exec("ALTER TABLE orders ADD COLUMN delivery_method TEXT NOT NULL DEFAULT 'accra_delivery'")
}
if (!orderColumns.has('delivery_fee_minor')) {
  db.exec('ALTER TABLE orders ADD COLUMN delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0)')
}

const seedProducts = [
  ['pendant-necklace', 'necklaces-pendants', 'Necklaces & Pendants', 'A diamond pendant necklace for a considered occasion.', '/images/products/pendant-necklace.jpg', 50000],
  ['bracelet', 'bracelets', 'Bracelets', 'A diamond bracelet with a refined, timeless profile.', '/images/products/bracelet.jpg', 20000],
  ['diamond-earrings', 'diamond-earrings', 'Diamond Earrings', 'Diamond earrings for day or evening.', '/images/products/diamond-earrings.jpg', 35000],
  ['diamond-ring', 'diamond-rings', 'Diamond Rings', 'A diamond ring chosen to mark a moment.', '/images/products/diamond-ring.jpg', 150000],
  ['diamond-watch', 'diamond-watches', 'Diamond Watches', 'A diamond-set watch with a distinctive presence.', '/images/products/diamond-watch.jpg', 200000],
]

const insertProduct = db.prepare(`
  INSERT OR IGNORE INTO products (id, slug, name, description, image, price_minor)
  VALUES (?, ?, ?, ?, ?, ?)
`)

const seed = db.transaction(() => {
  for (const product of seedProducts) insertProduct.run(...product)
})

seed()
