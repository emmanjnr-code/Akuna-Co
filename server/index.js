import 'dotenv/config'
import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer as createViteServer } from 'vite'
import { db } from './db.js'

const app = express()
const port = Number(process.env.PORT || 3000)
const production = process.env.NODE_ENV === 'production'
const appUrl = (process.env.APP_URL || `http://localhost:${port}`).replace(/\/$/, '')
const adminToken = process.env.ADMIN_API_TOKEN || ''
const root = process.cwd()

if (production && adminToken.length < 32) {
  throw new Error('Set ADMIN_API_TOKEN to a unique secret with at least 32 characters before production startup.')
}
if (production && !appUrl.startsWith('https://')) {
  throw new Error('Set APP_URL to the public HTTPS origin before production startup.')
}

const sendEmail = async ({ subject, text, replyTo }) => {
  const { RESEND_API_KEY, NOTIFICATION_EMAIL } = process.env
  if (!RESEND_API_KEY || !NOTIFICATION_EMAIL) {
    return { sent: false, reason: 'Resend email is not configured; the request was saved for the admin dashboard.' }
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'onboarding@resend.dev',
        to: [NOTIFICATION_EMAIL],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        text,
      }),
    })
    if (!response.ok) {
      console.error(`Admin notification email failed: Resend returned HTTP ${response.status}.`)
      return { sent: false, reason: 'The request was saved, but the admin notification email could not be sent.' }
    }
    return { sent: true }
  } catch (error) {
    console.error('Admin notification email failed:', error.message)
    return { sent: false, reason: 'The request was saved, but the admin notification email could not be sent.' }
  }
}

app.disable('x-powered-by')
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", 'https://checkout.paystack.com'],
      },
    },
  })
)

const publicApiLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const text = (value, max = 500) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254
const jsonBody = express.json({ limit: '20kb' })
const productFields = 'id, slug, name, description, image, price_minor AS priceMinor, active'

function requireFields(fields, body) {
  const values = Object.fromEntries(fields.map(([key, max]) => [key, text(body?.[key], max)]))
  const missing = fields.filter(([key]) => !values[key]).map(([key]) => key)
  if (missing.length) return { error: `Required fields: ${missing.join(', ')}` }
  if (values.email && !validEmail(values.email)) return { error: 'Enter a valid email address.' }
  return { values }
}

function validPreferredDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value >= new Date().toISOString().slice(0, 10)
}

function requireAdmin(req, res, next) {
  if (!adminToken) return res.status(503).json({ error: 'Admin access is not configured. Set ADMIN_API_TOKEN in the server environment.' })
  const supplied = req.get('authorization')?.replace(/^Bearer\s+/i, '') || ''
  const providedBuffer = Buffer.from(supplied)
  const expectedBuffer = Buffer.from(adminToken)
  if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
    return res.status(401).json({ error: 'Admin authentication required.' })
  }
  next()
}

const persistOrder = db.transaction(({ customer, items, reference, deliveryMethod, deliveryFeeMinor }) => {
  const insertOrder = db.prepare(`
    INSERT INTO orders (
      reference, customer_name, email, phone, delivery_address,
      delivery_method, delivery_fee_minor, total_minor
    )
    VALUES (@reference, @name, @email, @phone, @address, @deliveryMethod, @deliveryFeeMinor, @total)
  `)
  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, unit_price_minor, quantity)
    VALUES (?, ?, ?, ?, ?)
  `)
  const getProduct = db.prepare('SELECT id, name, price_minor FROM products WHERE id = ? AND active = 1')
  let total = 0
  const resolvedItems = items.map(({ productId, quantity }) => {
    const product = getProduct.get(productId)
    if (!product) throw new Error('One or more selected products are unavailable.')
    total += product.price_minor * quantity
    return { ...product, quantity }
  })
  const subtotal = total
  total += deliveryFeeMinor
  if (!Number.isSafeInteger(total) || total < 1) throw new Error('The order total is invalid.')

  const result = insertOrder.run({
    reference,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    address: customer.address,
    deliveryMethod,
    deliveryFeeMinor,
    total,
  })
  const orderId = Number(result.lastInsertRowid)
  for (const item of resolvedItems) insertItem.run(orderId, item.id, item.name, item.price_minor, item.quantity)
  return { id: orderId, subtotal, total, deliveryFeeMinor, items: resolvedItems }
})

app.get('/api/health', (req, res) => res.json({ status: 'ok' }))

app.get('/api/products', (req, res) => {
  const products = db.prepare(`SELECT ${productFields} FROM products WHERE active = 1 ORDER BY rowid`).all()
  res.json({ products })
})

app.get('/api/products/:slug', (req, res) => {
  const product = db.prepare(`SELECT ${productFields} FROM products WHERE slug = ? AND active = 1`).get(req.params.slug)
  if (!product) return res.status(404).json({ error: 'Product not found.' })
  res.json({ product })
})

app.post('/api/appointments', publicApiLimit, jsonBody, async (req, res, next) => {
  const result = requireFields(
    [['name', 120], ['email', 254], ['phone', 40], ['preferredDate', 40]],
    req.body
  )
  if (result.error) return res.status(400).json({ error: result.error })
  if (!validPreferredDate(result.values.preferredDate)) {
    return res.status(400).json({ error: 'Choose a valid date that is today or later.' })
  }
  const message = text(req.body.message, 2000)
  try {
    const { name, email, phone, preferredDate } = result.values
    const saved = db.prepare(`
      INSERT INTO appointments (name, email, phone, preferred_date, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(name, email, phone, preferredDate, message)
    const notification = await sendEmail({
      subject: 'New showroom appointment request',
      text: `Name: ${name}\nEmail: ${email}\nPhone: ${phone}\nPreferred date: ${preferredDate}\nMessage: ${message || '(none)'}`,
      replyTo: email,
    })
    res.status(201).json({ id: Number(saved.lastInsertRowid), message: 'Appointment request saved.', notification })
  } catch (error) {
    next(error)
  }
})

app.post('/api/enquiries', publicApiLimit, jsonBody, async (req, res, next) => {
  const result = requireFields([['name', 120], ['email', 254], ['subject', 160], ['message', 4000]], req.body)
  if (result.error) return res.status(400).json({ error: result.error })
  try {
    const { name, email, subject, message } = result.values
    const saved = db.prepare(`
      INSERT INTO enquiries (name, email, subject, message) VALUES (?, ?, ?, ?)
    `).run(name, email, subject, message)
    const notification = await sendEmail({
      subject: `Website enquiry: ${subject}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
      replyTo: email,
    })
    res.status(201).json({ id: Number(saved.lastInsertRowid), message: 'Your enquiry was saved.', notification })
  } catch (error) {
    next(error)
  }
})

app.post('/api/newsletter', publicApiLimit, jsonBody, (req, res) => {
  const email = text(req.body?.email, 254).toLowerCase()
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' })
  if (req.body?.consent !== true) return res.status(400).json({ error: 'Please confirm consent to receive occasional updates.' })
  const save = db.prepare(`
    INSERT INTO newsletter_subscribers (email)
    VALUES (?)
    ON CONFLICT(email) DO UPDATE SET active = 1
  `).run(email)
  res.status(201).json({
    message: save.changes ? 'Your subscription was saved.' : 'You are subscribed.',
    notice: 'Email campaigns are not configured yet. We have saved your consent and address securely.',
  })
})

app.post('/api/newsletter/unsubscribe', publicApiLimit, jsonBody, (req, res) => {
  const email = text(req.body?.email, 254).toLowerCase()
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' })
  db.prepare('UPDATE newsletter_subscribers SET active = 0 WHERE email = ?').run(email)
  res.json({ message: 'If this address was subscribed, it has been unsubscribed.' })
})

app.post('/api/orders', publicApiLimit, jsonBody, async (req, res, next) => {
  const manualTestOrder = !production && !process.env.PAYSTACK_SECRET_KEY
  if (production && !process.env.PAYSTACK_SECRET_KEY) {
    return res.status(503).json({ error: 'Checkout is not enabled yet. The site owner must configure Paystack keys.' })
  }
  const deliveryMethod = req.body?.deliveryMethod
  const deliveryMethods = {
    accra_delivery: { feeMinor: 3000, addressRequired: true },
    showroom_pickup: { feeMinor: 0, addressRequired: false },
    outside_accra_quote: { feeMinor: 0, addressRequired: true },
  }
  const delivery = deliveryMethods[deliveryMethod]
  if (!delivery) return res.status(400).json({ error: 'Choose a valid delivery or pickup option.' })
  if (!manualTestOrder && deliveryMethod === 'outside_accra_quote') {
    return res.status(400).json({ error: 'Please contact Akuna & Co. for an outside-Accra delivery quote before placing a paid order.' })
  }
  const fields = [['name', 120], ['email', 254], ['phone', 40]]
  if (delivery.addressRequired) fields.push(['address', 1000])
  const result = requireFields(fields, req.body?.customer)
  if (result.error) return res.status(400).json({ error: result.error })
  result.values.address = text(req.body?.customer?.address, 1000)
  const items = req.body?.items
  if (!Array.isArray(items) || items.length < 1 || items.length > 20) {
    return res.status(400).json({ error: 'Add between 1 and 20 products to your order.' })
  }
  const normalizedItems = []
  const quantities = new Map()
  for (const item of items) {
    if (typeof item?.productId !== 'string' || !/^[a-z0-9-]{1,60}$/.test(item.productId)) {
      return res.status(400).json({ error: 'An order contains an invalid product.' })
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      return res.status(400).json({ error: 'Product quantities must be between 1 and 10.' })
    }
    const quantity = (quantities.get(item.productId) || 0) + item.quantity
    if (quantity > 10) return res.status(400).json({ error: 'The order allows up to 10 of each product.' })
    quantities.set(item.productId, quantity)
  }
  for (const [productId, quantity] of quantities) normalizedItems.push({ productId, quantity })

  const reference = `AKN-${Date.now()}-${randomBytes(6).toString('hex')}`
  try {
    const order = persistOrder({
      customer: result.values,
      items: normalizedItems,
      reference,
      deliveryMethod,
      deliveryFeeMinor: delivery.feeMinor,
    })
    if (manualTestOrder) {
      const deliveryLabel = {
        accra_delivery: 'Accra delivery',
        showroom_pickup: 'Showroom pickup',
        outside_accra_quote: 'Outside Accra — quote requested',
      }[deliveryMethod]
      const notification = await sendEmail({
        subject: `New test order request: ${reference}`,
        replyTo: result.values.email,
        text: [
          `Reference: ${reference}`,
          `Customer: ${result.values.name}`,
          `Email: ${result.values.email}`,
          `Phone: ${result.values.phone}`,
          `Delivery: ${deliveryLabel}`,
          `Address / destination: ${result.values.address || '(showroom pickup)'}`,
          `Items subtotal: GHS ${(order.subtotal / 100).toFixed(2)}`,
          `Delivery fee: ${deliveryMethod === 'outside_accra_quote' ? 'Quote required' : `GHS ${(order.deliveryFeeMinor / 100).toFixed(2)}`}`,
          `Request total before any outside-Accra delivery quote: GHS ${(order.total / 100).toFixed(2)}`,
          '',
          'No payment was taken. Please confirm availability and delivery details with the customer.',
        ].join('\n'),
      })
      const status = deliveryMethod === 'outside_accra_quote' ? 'pending_delivery_quote' : 'pending_confirmation'
      db.prepare('UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE reference = ?').run(status, reference)
      return res.status(201).json({
        mode: 'manual_test',
        reference,
        status,
        subtotal: order.subtotal,
        deliveryFeeMinor: order.deliveryFeeMinor,
        total: order.total,
        currency: 'GHS',
        notification,
      })
    }
    let paystackResponse
    let payment
    try {
      paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          email: result.values.email,
          amount: order.total,
          currency: 'GHS',
          reference,
          callback_url: `${appUrl}/payment/verify`,
          channels: ['card', 'mobile_money'],
          metadata: { order_id: order.id, customer_name: result.values.name },
        }),
      })
      payment = await paystackResponse.json()
    } catch (error) {
      db.prepare(`UPDATE orders SET status = 'payment_initialization_failed', updated_at = CURRENT_TIMESTAMP WHERE reference = ?`).run(reference)
      console.error('Paystack initialization request failed:', error.message)
      return res.status(502).json({ error: 'Could not connect to Paystack. No payment was taken; please try again.' })
    }
    if (!paystackResponse.ok || payment.status !== true || !payment.data?.authorization_url) {
      db.prepare(`UPDATE orders SET status = 'payment_initialization_failed', updated_at = CURRENT_TIMESTAMP WHERE reference = ?`).run(reference)
      console.error('Paystack initialization failed:', payment.message || paystackResponse.status)
      return res.status(502).json({ error: 'Paystack could not start checkout. No payment was taken; please try again.' })
    }
    res.status(201).json({ authorizationUrl: payment.data.authorization_url, reference, total: order.total, currency: 'GHS' })
  } catch (error) {
    if (error.message.includes('unavailable') || error.message.includes('total')) {
      return res.status(400).json({ error: error.message })
    }
    next(error)
  }
})

async function verifyPaystackReference(reference) {
  if (!process.env.PAYSTACK_SECRET_KEY) throw Object.assign(new Error('Paystack checkout is not configured.'), { status: 503 })
  if (typeof reference !== 'string' || !/^AKN-[0-9]+-[a-f0-9]{12}$/.test(reference)) {
    throw Object.assign(new Error('Invalid payment reference.'), { status: 400 })
  }
  const order = db.prepare('SELECT * FROM orders WHERE reference = ?').get(reference)
  if (!order) throw Object.assign(new Error('Order not found.'), { status: 404 })
  if (order.status === 'paid') return { status: 'paid', reference, amount: order.total_minor, currency: order.currency }

  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
  })
  const result = await response.json()
  if (!response.ok || result.status !== true || !result.data) {
    throw Object.assign(new Error('Could not verify this payment with Paystack.'), { status: 502 })
  }
  const payment = result.data
  if (payment.reference !== reference || payment.amount !== order.total_minor || payment.currency !== 'GHS') {
    throw Object.assign(new Error('The payment details do not match this order.'), { status: 409 })
  }
  if (payment.status !== 'success') {
    return { status: 'pending', reference, message: 'Payment has not been confirmed. Check your payment method and try again.' }
  }

  const updated = db.prepare(`
    UPDATE orders SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE reference = ? AND status != 'paid'
  `).run(reference)
  if (updated.changes) {
    await sendEmail({
      subject: `Payment confirmed: order ${reference}`,
      text: `Order: ${reference}\nCustomer: ${order.customer_name}\nEmail: ${order.email}\nPhone: ${order.phone}\nDelivery address: ${order.delivery_address}\nTotal: GHS ${(order.total_minor / 100).toFixed(2)}`,
      replyTo: order.email,
    })
  }
  return { status: 'paid', reference, amount: order.total_minor, currency: order.currency }
}

app.get('/api/payments/verify', publicApiLimit, async (req, res, next) => {
  try {
    res.json(await verifyPaystackReference(req.query.reference))
  } catch (error) {
    next(error)
  }
})

app.post('/api/payments/webhook', express.raw({ type: 'application/json', limit: '50kb' }), async (req, res, next) => {
  const signature = req.get('x-paystack-signature') || ''
  const expected = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY || '').update(req.body).digest('hex')
  const actualBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  if (!process.env.PAYSTACK_SECRET_KEY || actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' })
  }
  try {
    const event = JSON.parse(req.body.toString('utf8'))
    if (event.event === 'charge.success' && event.data?.reference) {
      await verifyPaystackReference(event.data.reference)
    }
    res.sendStatus(200)
  } catch (error) {
    next(error)
  }
})

app.get('/api/admin/dashboard', requireAdmin, (req, res) => {
  const products = db.prepare(`SELECT ${productFields} FROM products ORDER BY rowid`).all()
  const appointments = db.prepare('SELECT * FROM appointments ORDER BY created_at DESC LIMIT 100').all()
  const enquiries = db.prepare('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 100').all()
  const subscribers = db.prepare('SELECT * FROM newsletter_subscribers ORDER BY consented_at DESC LIMIT 500').all()
  const orders = db.prepare(`
    SELECT orders.*,
      json_group_array(json_object(
        'product', order_items.product_name,
        'unitPrice', order_items.unit_price_minor,
        'quantity', order_items.quantity
      )) AS items
    FROM orders LEFT JOIN order_items ON order_items.order_id = orders.id
    GROUP BY orders.id ORDER BY orders.created_at DESC LIMIT 100
  `).all()
  res.json({ products, appointments, enquiries, subscribers, orders })
})

app.patch('/api/admin/products/:id', requireAdmin, jsonBody, (req, res) => {
  const priceMinor = req.body?.priceMinor
  const active = req.body?.active
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0 || priceMinor > 100000000) {
    return res.status(400).json({ error: 'Price must be a non-negative GHS amount in pesewas.' })
  }
  if (typeof active !== 'boolean') return res.status(400).json({ error: 'Active must be true or false.' })
  const result = db.prepare(`
    UPDATE products SET price_minor = ?, active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(priceMinor, active ? 1 : 0, req.params.id)
  if (!result.changes) return res.status(404).json({ error: 'Product not found.' })
  res.json({ message: 'Product updated.' })
})

const allowedPages = new Set([
  '/', '/collections', '/cart', '/appointments', '/contact', '/newsletter', '/about',
  '/services/shipping-returns', '/services/personalization', '/services/care-repair',
  '/privacy', '/terms', '/admin', '/payment/verify',
])

app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }))

if (production) {
  const dist = resolve(root, 'dist')
  if (!existsSync(resolve(dist, 'index.html'))) {
    throw new Error('Production build is missing. Run npm run build before starting the production server.')
  }
  app.use(express.static(dist, { index: false, maxAge: '1h' }))
} else {
  const vite = await createViteServer({
    root,
    server: { middlewareMode: true, ws: { port: port + 1 } },
    appType: 'spa',
  })
  app.use(vite.middlewares)
}

app.use((req, res, next) => {
  if (req.method !== 'GET' || !req.accepts('html')) return next()
  const path = req.path
  const isProductPage = /^\/products\/[a-z0-9-]+$/.test(path)
  if (!allowedPages.has(path) && !isProductPage) return res.status(404).send('Page not found.')
  if (production) return res.sendFile(resolve(root, 'dist/index.html'))
  next()
})

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  const status = Number.isInteger(error.status) ? error.status : 500
  if (status >= 500) console.error('Request failed:', error)
  res.status(status).json({ error: status >= 500 ? 'A server error occurred. Please try again later.' : error.message })
})

app.listen(port, () => {
  console.log(`Akuna & Co. server listening at ${appUrl}`)
  if (!process.env.PAYSTACK_SECRET_KEY) console.warn('Paystack checkout is disabled until PAYSTACK_SECRET_KEY is configured.')
  if (!adminToken) console.warn('Admin dashboard is disabled until ADMIN_API_TOKEN is configured.')
})
