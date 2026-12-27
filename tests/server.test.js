import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

let child
let baseUrl
let tempDirectory
let output = ''
let deliveryChild
let deliveryBaseUrl
let deliveryTempDirectory
let deliveryOutput = ''
const adminToken = 'test-only-admin-token-248e63-use-a-long-random-value'

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  return port
}

async function request(path, options) {
  const response = await fetch(`${baseUrl}${path}`, options)
  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json') ? await response.json() : await response.text()
  return { response, body }
}

describe('Akuna backend integration', () => {
  before(async () => {
    tempDirectory = await mkdtemp(join(tmpdir(), 'akuna-backend-test-'))
    const port = await freePort()
    baseUrl = `http://127.0.0.1:${port}`
    child = spawn(process.execPath, ['server/index.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        APP_URL: `https://akuna.test`,
        DATABASE_PATH: join(tempDirectory, 'test.sqlite'),
        ADMIN_API_TOKEN: adminToken,
        PAYSTACK_SECRET_KEY: '',
        RESEND_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk })

    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Backend exited early:\n${output}`)
      try {
        const response = await fetch(`${baseUrl}/api/health`)
        if (response.ok) return
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Backend did not become ready:\n${output}`)
  })

  after(async () => {
    if (child && child.exitCode === null) {
      child.kill()
      await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 3000))])
    }
    if (deliveryChild && deliveryChild.exitCode === null) {
      deliveryChild.kill()
      await Promise.race([once(deliveryChild, 'exit'), new Promise((resolve) => setTimeout(resolve, 3000))])
    }
    if (tempDirectory) await rm(tempDirectory, { recursive: true, force: true })
    if (deliveryTempDirectory) await rm(deliveryTempDirectory, { recursive: true, force: true })
  })

  it('serves real page routes and returns a not-found response for unknown pages', async () => {
    for (const path of ['/', '/collections', '/cart', '/appointments', '/contact', '/newsletter', '/about', '/products/necklaces-pendants', '/privacy', '/terms']) {
      const { response } = await request(path, { headers: { Accept: 'text/html' } })
      assert.equal(response.status, 200, `${path} should resolve to the site`)
    }
    const unknown = await request('/not-a-real-page', { headers: { Accept: 'text/html' } })
    assert.equal(unknown.response.status, 404)
  })

  it('serves GHS product prices from the database, not from checkout input', async () => {
    const { response, body } = await request('/api/products')
    assert.equal(response.status, 200)
    assert.deepEqual(body.products.map(({ id, priceMinor }) => [id, priceMinor]), [
      ['pendant-necklace', 50000],
      ['bracelet', 20000],
      ['diamond-earrings', 35000],
      ['diamond-ring', 150000],
      ['diamond-watch', 200000],
    ])
  })

  it('validates and persists appointments and contact messages', async () => {
    const invalid = await request('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'not-an-email', phone: '123', preferredDate: 'tomorrow' }),
    })
    assert.equal(invalid.response.status, 400)

    const invalidDate = await request('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'client@example.com', phone: '123', preferredDate: '2020-02-30' }),
    })
    assert.equal(invalidDate.response.status, 400)

    const appointment = await request('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Client', email: 'client@example.com', phone: '+233201234567', preferredDate: '2027-01-10', message: 'Afternoon appointment' }),
    })
    assert.equal(appointment.response.status, 201)
    assert.equal(appointment.body.notification.sent, false)

    const enquiry = await request('/api/enquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Client', email: 'client@example.com', subject: 'Bracelet', message: 'Is this available?' }),
    })
    assert.equal(enquiry.response.status, 201)

    const dashboard = await request('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(dashboard.response.status, 200)
    assert.equal(dashboard.body.appointments.length, 1)
    assert.equal(dashboard.body.appointments[0].message, 'Afternoon appointment')
    assert.equal(dashboard.body.enquiries.length, 1)
  })

  it('requires consent for newsletter storage and supports duplicate subscriptions', async () => {
    const withoutConsent = await request('/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@example.com' }),
    })
    assert.equal(withoutConsent.response.status, 400)

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const subscription = await request('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'Reader@example.com', consent: true }),
      })
      assert.equal(subscription.response.status, 201)
    }
    const dashboard = await request('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(dashboard.body.subscribers.length, 1)
    assert.equal(dashboard.body.subscribers[0].email, 'reader@example.com')

    const unsubscribe = await request('/api/newsletter/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@example.com' }),
    })
    assert.equal(unsubscribe.response.status, 200)
    const updated = await request('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(updated.body.subscribers[0].active, 0)
  })

  it('protects admin data and validates product price updates', async () => {
    const denied = await request('/api/admin/dashboard')
    assert.equal(denied.response.status, 401)

    const badPrice = await request('/api/admin/products/bracelet', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceMinor: -10, active: true }),
    })
    assert.equal(badPrice.response.status, 400)

    const updated = await request('/api/admin/products/bracelet', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceMinor: 22500, active: true }),
    })
    assert.equal(updated.response.status, 200)
    const product = await request('/api/products/bracelets')
    assert.equal(product.body.product.priceMinor, 22500)
  })

  it('keeps checkout disabled until a Paystack secret is configured', async () => {
    const order = await request('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: { name: 'Test Client', email: 'client@example.com', phone: '+233201234567', address: 'Accra' },
        items: [{ productId: 'bracelet', quantity: 1 }],
      }),
    })
    assert.equal(order.response.status, 503)
    assert.match(order.body.error, /Paystack keys/)
  })

  it('creates no-payment test orders with configured delivery options in development', async () => {
    deliveryTempDirectory = await mkdtemp(join(tmpdir(), 'akuna-delivery-test-'))
    const port = await freePort()
    deliveryBaseUrl = `http://127.0.0.1:${port}`
    deliveryChild = spawn(process.execPath, ['server/index.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        APP_URL: deliveryBaseUrl,
        DATABASE_PATH: join(deliveryTempDirectory, 'delivery.sqlite'),
        PAYSTACK_SECRET_KEY: '',
        RESEND_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    deliveryChild.stdout.setEncoding('utf8').on('data', (chunk) => { deliveryOutput += chunk })
    deliveryChild.stderr.setEncoding('utf8').on('data', (chunk) => { deliveryOutput += chunk })

    const deadline = Date.now() + 15000
    let deliveryReady = false
    while (Date.now() < deadline) {
      if (deliveryChild.exitCode !== null) throw new Error(`Delivery test server exited early:\n${deliveryOutput}`)
      try {
        const response = await fetch(`${deliveryBaseUrl}/api/health`)
        if (response.ok) {
          deliveryReady = true
          break
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.equal(deliveryReady, true, `Delivery test server did not start:\n${deliveryOutput}`)

    const createOrder = (deliveryMethod, customer = { name: 'Test Client', email: 'client@example.com', phone: '+233201234567', address: 'East Legon, Accra' }) =>
      fetch(`${deliveryBaseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer, items: [{ productId: 'bracelet', quantity: 1 }], deliveryMethod }),
      })

    const accra = await createOrder('accra_delivery')
    const accraBody = await accra.json()
    assert.equal(accra.status, 201)
    assert.equal(accraBody.mode, 'manual_test')
    assert.equal(accraBody.status, 'pending_confirmation')
    assert.equal(accraBody.subtotal, 20000)
    assert.equal(accraBody.deliveryFeeMinor, 3000)
    assert.equal(accraBody.total, 23000)
    assert.equal(accraBody.notification.sent, false)

    const pickup = await createOrder('showroom_pickup', { name: 'Pickup Client', email: 'pickup@example.com', phone: '+233201234568' })
    const pickupBody = await pickup.json()
    assert.equal(pickup.status, 201)
    assert.equal(pickupBody.deliveryFeeMinor, 0)
    assert.equal(pickupBody.total, 20000)

    const outsideAccra = await createOrder('outside_accra_quote', { name: 'Courier Client', email: 'courier@example.com', phone: '+233201234569', address: 'Kumasi, Ashanti Region' })
    const outsideBody = await outsideAccra.json()
    assert.equal(outsideAccra.status, 201)
    assert.equal(outsideBody.status, 'pending_delivery_quote')
    assert.equal(outsideBody.deliveryFeeMinor, 0)
    assert.equal(outsideBody.total, 20000)

    const invalid = await createOrder('free_shipping')
    assert.equal(invalid.status, 400)
  })
})
