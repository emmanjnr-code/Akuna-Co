const CART_KEY = 'akuna-cart-v1'
const main = document.querySelector('#maincontent')
const emailAddress = 'emmanuelwepia@gmail.com'
const emailDraftLink = (subject, body) => {
  if (!import.meta.env.DEV) return ''
  const params = new URLSearchParams({ view: 'cm', fs: '1', to: emailAddress, su: subject, body })
  const href = `https://mail.google.com/mail/?${params.toString()}`
  return `<a class="email-draft" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open Gmail draft to ${emailAddress} (then click Send)</a>`
}
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])
const money = (minor) => new Intl.NumberFormat('en-GH', {
  style: 'currency',
  currency: 'GHS',
  minimumFractionDigits: 2,
}).format(minor / 100)

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

function readCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(CART_KEY) || '[]')
    if (!Array.isArray(saved)) throw new Error('Cart data is not a list.')
    return saved.filter((item) =>
      typeof item?.productId === 'string' &&
      /^[a-z0-9-]{1,60}$/.test(item.productId) &&
      Number.isInteger(item.quantity) &&
      item.quantity > 0 &&
      item.quantity <= 10
    )
  } catch (error) {
    console.warn('Could not read the saved cart; clearing invalid local cart data.', error)
    localStorage.removeItem(CART_KEY)
    return []
  }
}

function writeCart(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart))
  updateCartCount()
}

function updateCartCount() {
  const count = readCart().reduce((sum, item) => sum + item.quantity, 0)
  document.querySelectorAll('.cart-count').forEach((node) => {
    node.textContent = String(count)
  })
}

function heading(kicker, title, description = '') {
  return `<header class="page-heading"><span class="kicker">${esc(kicker)}</span><h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ''}</header>`
}

function page(content, { wide = false } = {}) {
  main.className = 'page-main'
  const backControl = location.pathname === '/'
    ? ''
    : `<button type="button" class="back-tab" data-back aria-label="Return to the previous page"><span aria-hidden="true">&larr;</span> Back</button>`
  main.innerHTML = `<div class="page-wrap${wide ? ' page-wide' : ''}">${backControl}${content}</div>`
  main.querySelector('[data-back]')?.addEventListener('click', () => {
    let sameSiteReferrer = false
    try {
      sameSiteReferrer = document.referrer && new URL(document.referrer).origin === location.origin
    } catch {
      sameSiteReferrer = false
    }
    if (sameSiteReferrer) history.back()
    else location.assign('/')
  })
  window.scrollTo(0, 0)
}

function setTitle(title, description = '') {
  document.title = `${title} | Akuna & Co.`
  const meta = document.querySelector('meta[name="description"]')
  if (meta && description) meta.content = description
}

async function getProducts() {
  return (await api('/api/products')).products
}

function productCard(product) {
  return `
    <article class="category-card">
      <a class="card-img" href="/products/${esc(product.slug)}" aria-label="View ${esc(product.name)}">
        <img loading="lazy" decoding="async" src="${esc(product.image)}" alt="${esc(product.name)}">
      </a>
      <div class="card-content">
        <h2><a href="/products/${esc(product.slug)}">${esc(product.name)}</a></h2>
        <span class="category-price">${money(product.priceMinor)}</span>
        <a href="/products/${esc(product.slug)}" class="card-link">View piece &rarr;</a>
      </div>
    </article>`
}

async function renderCollections() {
  setTitle('Collections', 'Explore jewelry and accessories from Akuna & Co. in Accra.')
  try {
    const products = await getProducts()
    page(`${heading('Akuna & Co.', 'The collections', 'Discover our jewelry and accessories. All listed prices are in Ghana cedis.') }
      <div class="category-grid page-products">${products.map(productCard).join('')}</div>`, { wide: true })
  } catch (error) {
    page(`${heading('Collections', 'Our collections', 'We are unable to load the collection right now.') }<p class="form-status" data-state="error">${esc(error.message)}</p>`)
  }
}

async function renderProduct(slug) {
  setTitle('Collection piece')
  try {
    const { product } = await api(`/api/products/${encodeURIComponent(slug)}`)
    setTitle(product.name, product.description)
    page(`
      <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/collections">Collections</a> / <span>${esc(product.name)}</span></nav>
      <article class="product-detail">
        <a class="card-img" href="${esc(product.image)}" aria-label="Open full-size ${esc(product.name)} image"><img src="${esc(product.image)}" alt="${esc(product.name)}"></a>
        <div>
          <span class="kicker">Akuna &amp; Co. collection</span>
          <h1>${esc(product.name)}</h1>
          <p class="product-price">${money(product.priceMinor)}</p>
          <p class="product-description">${esc(product.description)}</p>
          <p class="notice-panel">Price shown in Ghana cedis. Payment is securely handled by Paystack. Availability and delivery arrangements will be confirmed with your order.</p>
          <div class="product-controls">
            <label for="product-quantity">Quantity</label>
            <input id="product-quantity" type="number" min="1" max="10" value="1">
            <button type="button" class="btn-primary" data-add-to-cart="${esc(product.id)}">Add to bag</button>
          </div>
          <p class="form-status" id="product-status" role="status" aria-live="polite"></p>
          <a class="hero-secondary" href="/contact?product=${encodeURIComponent(product.slug)}">Ask us about this piece</a>
        </div>
      </article>`, { wide: true })
    main.querySelector('[data-add-to-cart]').addEventListener('click', () => {
      const quantity = Number(main.querySelector('#product-quantity').value)
      const status = main.querySelector('#product-status')
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        status.textContent = 'Choose a quantity from 1 to 10.'
        status.dataset.state = 'error'
        return
      }
      const cart = readCart()
      const existing = cart.find((item) => item.productId === product.id)
      if (existing && existing.quantity + quantity > 10) {
        status.textContent = 'The bag allows up to 10 of each piece.'
        status.dataset.state = 'error'
        return
      }
      if (existing) existing.quantity += quantity
      else cart.push({ productId: product.id, quantity })
      writeCart(cart)
      status.dataset.state = 'success'
      status.textContent = `${product.name} added to your bag.`
    })
  } catch (error) {
    setTitle('Product not found')
    page(`${heading('Collections', 'This piece is unavailable', error.message)}<a class="btn-primary" href="/collections">Browse collections</a>`)
  }
}

async function renderCart() {
  setTitle('Your bag')
  const cart = readCart()
  if (!cart.length) {
    page(`${heading('Your selection', 'Your bag is empty', 'Explore the collection and add a piece to begin an order.') }<a class="btn-primary" href="/collections">Browse collections</a>`)
    return
  }
  try {
    const products = await getProducts()
    const lines = cart.map((item) => {
      const product = products.find((entry) => entry.id === item.productId)
      return product ? { ...product, quantity: item.quantity } : null
    }).filter(Boolean)
    if (!lines.length) {
      writeCart([])
      page(`${heading('Your selection', 'Your bag is empty', 'The saved items are no longer available.') }<a class="btn-primary" href="/collections">Browse collections</a>`)
      return
    }
    const total = lines.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0)
    page(`
      ${heading('Your selection', 'Your bag', 'Review your selection before continuing to secure checkout.')}
      <div class="cart-list">${lines.map((item) => `
        <article class="cart-line">
          <img src="${esc(item.image)}" alt="">
          <div><h2><a href="/products/${esc(item.slug)}">${esc(item.name)}</a></h2>
            <p>${money(item.priceMinor)} × ${item.quantity}</p></div>
          <button type="button" data-remove="${esc(item.id)}" aria-label="Remove ${esc(item.name)}">Remove</button>
        </article>`).join('')}</div>
      <div class="cart-total delivery-summary">
        <p><span>Items subtotal</span><strong id="items-subtotal">${money(total)}</strong></p>
        <p><span>Delivery</span><strong id="delivery-fee">GHS 30.00</strong></p>
        <p><span>Request total</span><strong id="request-total">${money(total + 3000)}</strong></p>
        <small id="delivery-note">Flat-rate delivery within Accra. No payment is taken in this test checkout.</small>
      </div>
      <form class="site-form" id="checkout-form">
        <h2 class="page-title">Delivery and contact</h2>
        <label>Full name<input name="name" autocomplete="name" maxlength="120" required></label>
        <label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <label>Phone number<input name="phone" type="tel" autocomplete="tel" maxlength="40" required></label>
        <label>Delivery option
          <select name="deliveryMethod" id="delivery-method" required>
            <option value="accra_delivery" selected>Accra delivery · GHS 30</option>
            <option value="showroom_pickup">Free showroom pickup</option>
            ${import.meta.env.DEV ? '<option value="outside_accra_quote">Outside Accra · request a delivery quote</option>' : ''}
          </select>
        </label>
        <label id="delivery-address-label">Delivery address<textarea name="address" autocomplete="street-address" maxlength="1000" required></textarea></label>
        <p class="notice-panel">Test checkout only: your request will be saved for manual confirmation. No payment is taken.</p>
        <button class="btn-primary" type="submit">Submit order request · ${money(total + 3000)}</button>
        <p class="form-status" role="status" aria-live="polite"></p>
      </form>`, { wide: true })

    main.querySelectorAll('[data-remove]').forEach((button) => {
      button.addEventListener('click', () => {
        writeCart(readCart().filter((item) => item.productId !== button.dataset.remove))
        renderCart()
      })
    })
    const checkoutForm = main.querySelector('#checkout-form')
    const deliverySelect = checkoutForm.querySelector('#delivery-method')
    const addressField = checkoutForm.querySelector('[name="address"]')
    const addressLabel = checkoutForm.querySelector('#delivery-address-label')
    const deliveryFee = main.querySelector('#delivery-fee')
    const requestTotal = main.querySelector('#request-total')
    const deliveryNote = main.querySelector('#delivery-note')
    const checkoutButton = checkoutForm.querySelector('[type="submit"]')
    const updateDeliverySummary = () => {
      const method = deliverySelect.value
      const feeMinor = method === 'accra_delivery' ? 3000 : 0
      const requiresAddress = method !== 'showroom_pickup'
      addressField.required = requiresAddress
      addressLabel.firstChild.textContent = method === 'showroom_pickup' ? 'Pickup notes (optional)' : 'Delivery address / destination'
      deliveryFee.textContent = method === 'outside_accra_quote' ? 'Quote required' : money(feeMinor)
      requestTotal.textContent = money(total + feeMinor)
      checkoutButton.textContent = `Submit order request · ${money(total + feeMinor)}`
      deliveryNote.textContent = method === 'outside_accra_quote'
        ? 'We will contact you to confirm a nationwide delivery quote before dispatch. No payment is taken.'
        : method === 'showroom_pickup'
          ? 'Showroom pickup is free. We will contact you to confirm availability. No payment is taken.'
          : 'Flat-rate delivery within Accra. No payment is taken in this test checkout.'
    }
    deliverySelect.addEventListener('change', updateDeliverySummary)
    updateDeliverySummary()
    checkoutForm.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget
      const status = form.querySelector('.form-status')
      const submit = form.querySelector('[type="submit"]')
      submit.disabled = true
      status.textContent = 'Saving your order request…'
      status.dataset.state = ''
      try {
        const data = Object.fromEntries(new FormData(form))
        const order = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify({
            customer: { name: data.name, email: data.email, phone: data.phone, address: data.address },
            deliveryMethod: data.deliveryMethod,
            items: readCart(),
          }),
        })
        if (order.mode === 'manual_test') {
          localStorage.removeItem(CART_KEY)
          updateCartCount()
          const deliveryLabels = {
            accra_delivery: 'Accra delivery · GHS 30',
            showroom_pickup: 'Free showroom pickup',
            outside_accra_quote: 'Outside Accra · delivery quote requested',
          }
          const deliveryMessage = order.status === 'pending_delivery_quote'
            ? 'We’ll contact you to confirm a delivery quote before dispatch.'
            : order.status === 'pending_confirmation'
              ? 'We’ll contact you to confirm your order and delivery or pickup details.'
              : 'Your order request has been saved.'
          const notificationMessage = order.notification?.sent
            ? `An admin notification was emailed to ${emailAddress}.`
            : ''
          const orderEmailBody = [
            `Order reference: ${order.reference}`,
            `Name: ${data.name}`,
            `Email: ${data.email}`,
            `Phone: ${data.phone}`,
            `Delivery option: ${deliveryLabels[data.deliveryMethod]}`,
            `Address / destination: ${data.address || '(showroom pickup)'}`,
            `Items: ${lines.map((item) => `${item.name} × ${item.quantity}`).join(', ')}`,
            `Items subtotal: ${money(order.subtotal)}`,
            `Delivery fee: ${order.status === 'pending_delivery_quote' ? 'Quote required' : money(order.deliveryFeeMinor)}`,
            `Request total before any outside-Accra delivery quote: ${money(order.total)}`,
            'No payment was taken.',
          ].join('\n')
          const orderDraftLink = emailDraftLink(`Test order request ${order.reference}`, orderEmailBody)
          page(`${heading('Order request saved', 'Thank you', `${deliveryMessage} No payment was taken. Reference: ${order.reference}.`)}
            ${notificationMessage ? `<p class="notice-panel">${esc(notificationMessage)}</p>` : ''}
            ${orderDraftLink ? `<p>${orderDraftLink}</p>` : ''}
            <a class="btn-primary" href="/collections">Continue browsing</a>`, { wide: true })
          return
        }
        sessionStorage.setItem('akuna-last-order', JSON.stringify({ reference: order.reference, total: order.total }))
        window.location.assign(order.authorizationUrl)
      } catch (error) {
        status.textContent = error.message
        status.dataset.state = 'error'
        submit.disabled = false
      }
    })
  } catch (error) {
    page(`${heading('Your selection', 'Unable to load your bag', error.message)}<a class="btn-primary" href="/collections">Continue shopping</a>`)
  }
}

function renderFormPage(kind) {
  const today = new Date()
  const minAppointmentDate = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-')
  const appointmentYears = Array.from({ length: 11 }, (_, index) => today.getFullYear() + index)
  const pages = {
    appointments: {
      title: 'Arrange a visit',
      description: 'Request a showroom appointment in East Legon. We will follow up to confirm the details.',
      form: `<label>Full name<input name="name" autocomplete="name" maxlength="120" required></label>
        <label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <label>Phone number<input name="phone" type="tel" autocomplete="tel" maxlength="40" required></label>
      <fieldset class="appointment-date-field">
        <legend>Preferred visit date</legend>
        <div class="appointment-date-selects">
          <label>Month<select data-appointment-date="month" required><option value="">Month</option>${Array.from({ length: 12 }, (_, index) => `<option value="${String(index + 1).padStart(2, '0')}">${new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2020, index, 1))}</option>`).join('')}</select></label>
          <label>Day<select data-appointment-date="day" required><option value="">Day</option></select></label>
          <label>Year<select data-appointment-date="year" required><option value="">Year</option>${appointmentYears.map((year) => `<option value="${year}">${year}</option>`).join('')}</select></label>
        </div>
        <label class="appointment-calendar-field">Or choose from calendar<input data-appointment-date-calendar name="preferredDate" type="date" min="${minAppointmentDate}" required></label>
        <span class="appointment-date-hint">Choose a month, day, and year, or use the calendar.</span>
      </fieldset>
        <label>Anything we should know?<textarea name="message" maxlength="2000"></textarea></label>`,
      endpoint: '/api/appointments',
      success: 'Your appointment request is saved. We will contact you to confirm.',
      button: 'Request an appointment',
    },
    contact: {
      title: 'Contact Akuna & Co.',
      description: `Send our team a message. We will reply to the email address you provide, or contact us directly at ${emailAddress}.`,
      form: `<label>Full name<input name="name" autocomplete="name" maxlength="120" required></label>
        <label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <label>Subject<input name="subject" maxlength="160" value="${esc(new URLSearchParams(location.search).get('product') ? `Enquiry about ${new URLSearchParams(location.search).get('product').replaceAll('-', ' ')}` : '')}" required></label>
        <label>Message<textarea name="message" maxlength="4000" required></textarea></label>`,
      endpoint: '/api/enquiries',
      success: 'Your enquiry is saved. Our team will follow up.',
      button: 'Send enquiry',
    },
    newsletter: {
      title: 'A note from Akuna',
      description: 'Subscribe for occasional collection and showroom updates. We save your address and consent; email campaigns are not configured yet.',
      form: `<label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <label class="consent-row"><input name="consent" type="checkbox" required><span>I agree to receive occasional email updates from Akuna &amp; Co. I can ask to unsubscribe at any time.</span></label>`,
      endpoint: '/api/newsletter',
      success: 'Your subscription was saved.',
      button: 'Subscribe',
      newsletter: true,
    },
  }
  const config = pages[kind]
  setTitle(config.title, config.description)
  const params = new URLSearchParams(location.search)
  const enquirySubject = params.get('subject') || params.get('product')?.replaceAll('-', ' ')
  const contactForm = kind === 'contact' && enquirySubject
    ? config.form.replace('value=""', `value="${esc(`Enquiry about ${enquirySubject}`)}"`)
    : config.form
  page(`
    ${heading('Akuna & Co. · East Legon, Accra', config.title, config.description)}
    ${kind === 'contact' ? `<p class="page-copy">Email: <a href="mailto:${emailAddress}">${emailAddress}</a></p>` : ''}
    ${kind === 'appointments' ? `<section class="appointment-location" aria-labelledby="appointment-location-title">
      <div class="appointment-location-copy">
        <span class="kicker">East Legon · Accra, Ghana</span>
        <h2 id="appointment-location-title">Visit our showroom</h2>
        <p>See the Akuna &amp; Co. storefront and request a visit using the appointment form below.</p>
      </div>
      <img src="/images/akuna-east-legon-store.jpeg" alt="Akuna &amp; Co. storefront in East Legon, Accra" loading="lazy" decoding="async">
    </section>` : ''}
    <form class="site-form" data-endpoint="${config.endpoint}" data-success="${esc(config.success)}" ${config.newsletter ? 'data-newsletter="true"' : ''}>
      ${contactForm || config.form}
      <button class="btn-primary" type="submit">${esc(config.button)}</button>
      <p class="form-status" role="status" aria-live="polite"></p>
    </form>
    ${config.newsletter ? `<section class="unsubscribe-section">
      <h2 class="page-title">Already subscribed?</h2>
      <p class="page-copy">Enter your email to unsubscribe from future updates.</p>
      <form class="site-form" id="newsletter-unsubscribe">
        <label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <button class="text-button" type="submit">Unsubscribe</button>
        <p class="form-status" role="status" aria-live="polite"></p>
      </form>
    </section>` : ''}`)
  const appointmentDate = main.querySelector('.appointment-date-field')
  if (appointmentDate) {
    const dateInput = appointmentDate.querySelector('[data-appointment-date-calendar]')
    const monthSelect = appointmentDate.querySelector('[data-appointment-date="month"]')
    const daySelect = appointmentDate.querySelector('[data-appointment-date="day"]')
    const yearSelect = appointmentDate.querySelector('[data-appointment-date="year"]')
    const addYearOption = (year) => {
      if ([...yearSelect.options].some((option) => option.value === String(year))) return
      yearSelect.add(new Option(String(year), String(year)))
    }
    const updateDays = () => {
      const previousDay = daySelect.value
      const selectedYear = Number(yearSelect.value) || today.getFullYear()
      const selectedMonth = Number(monthSelect.value) || 1
      const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate()
      daySelect.replaceChildren(new Option('Day', ''))
      for (let day = 1; day <= daysInMonth; day += 1) {
        daySelect.add(new Option(String(day), String(day).padStart(2, '0')))
      }
      if (Number(previousDay) <= daysInMonth) daySelect.value = previousDay
    }
    const updateDateFromSelects = () => {
      if (!monthSelect.value || !daySelect.value || !yearSelect.value) {
        dateInput.value = ''
        return
      }
      dateInput.value = `${yearSelect.value}-${monthSelect.value}-${daySelect.value}`
    }
    monthSelect.addEventListener('change', () => {
      updateDays()
      updateDateFromSelects()
    })
    yearSelect.addEventListener('change', () => {
      updateDays()
      updateDateFromSelects()
    })
    daySelect.addEventListener('change', updateDateFromSelects)
    dateInput.addEventListener('change', () => {
      if (!dateInput.value) return
      const [year, month, day] = dateInput.value.split('-')
      addYearOption(year)
      yearSelect.value = year
      monthSelect.value = month
      updateDays()
      daySelect.value = day
    })
  }
  main.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const status = form.querySelector('.form-status')
    const button = form.querySelector('[type="submit"]')
    button.disabled = true
    status.dataset.state = ''
    status.textContent = 'Saving securely…'
    try {
      const formData = new FormData(form)
      const body = Object.fromEntries(formData)
      if (form.dataset.newsletter) body.consent = formData.has('consent')
      const result = await api(form.dataset.endpoint, { method: 'POST', body: JSON.stringify(body) })
      const notificationText = [form.dataset.success, result.notice].filter(Boolean).join(' ')
      if (import.meta.env.DEV && result.notification?.sent === false && ['appointments', 'contact'].includes(kind)) {
        const labels = { name: 'Name', email: 'Email', phone: 'Phone', preferredDate: 'Preferred date', message: 'Message', subject: 'Subject' }
        const emailBody = Object.entries(body)
          .filter(([, value]) => value)
          .map(([key, value]) => `${labels[key] || key}: ${value}`)
          .join('\n')
        status.innerHTML = `${esc(notificationText)}<br>${emailDraftLink(kind === 'appointments' ? 'Showroom appointment request' : body.subject || 'Website enquiry', emailBody)}`
      } else {
        status.textContent = notificationText
      }
      status.dataset.state = 'success'
      form.reset()
    } catch (error) {
      status.textContent = error.message
      status.dataset.state = 'error'
    } finally {
      button.disabled = false
    }
  })
  const unsubscribeForm = main.querySelector('#newsletter-unsubscribe')
  if (unsubscribeForm) {
    unsubscribeForm.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget
      const status = form.querySelector('.form-status')
      const button = form.querySelector('[type="submit"]')
      button.disabled = true
      try {
        const result = await api('/api/newsletter/unsubscribe', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(new FormData(form))),
        })
        status.textContent = result.message
        status.dataset.state = 'success'
        form.reset()
      } catch (error) {
        status.textContent = error.message
        status.dataset.state = 'error'
      } finally {
        button.disabled = false
      }
    })
  }
}

function renderContentPage(path) {
  const pages = {
    '/about': {
      title: 'Our story',
      content: `<p>Akuna &amp; Co. welcomes clients to explore jewelry and personal gifts from East Legon, Accra.</p>
        <h2 id="packaging">Considered details</h2>
        <p>Ask our team about presentation, personalization, and the pieces shown in our collections.</p>
        <p><a href="/collections">Explore the collections</a> or <a href="/contact">send us an enquiry</a>.</p>`,
    },
    '/services/shipping-returns': {
      title: 'Shipping & returns',
      content: `<p>Delivery, timing, and return arrangements are confirmed individually with each order.</p>
        <p>Contact us before ordering if you need details about delivery to your location.</p>
        <p><a href="/contact">Ask about shipping or returns</a>.</p>`,
    },
    '/services/personalization': {
      title: 'Personalization',
      content: `<p>Contact the showroom to discuss personal details for a gift or selected piece.</p>
        <p><a href="/contact?subject=Personalization">Enquire about personalization</a>.</p>`,
    },
    '/services/care-repair': {
      title: 'Care & repair',
      content: `<p>Contact our team with the piece and service you have in mind. We will confirm whether assistance is available.</p>
        <p><a href="/contact?subject=Care%20and%20repair">Request care or repair information</a>.</p>`,
    },
    '/privacy': {
      title: 'Privacy',
      content: `<p>Order details, appointment requests, contact enquiries, and newsletter consent are stored by this site so Akuna &amp; Co. can respond and manage requests.</p>
        <p>Payments are processed by Paystack. This site does not store card numbers or security codes. Newsletter campaigns are not sent until an email provider is configured.</p>
        <p>To ask about, correct, or remove information you have submitted, <a href="/contact">contact Akuna &amp; Co.</a></p>`,
    },
    '/terms': {
      title: 'Terms of service',
      content: `<p>Prices are shown in Ghana cedis. An order request is not accepted until payment is confirmed. Product availability and delivery arrangements are confirmed by Akuna &amp; Co.</p>
        <p>Please contact the showroom before payment if you need clarification about a product, delivery, or return.</p>
        <p>These site terms are a starter draft and should be reviewed for the business before public launch.</p>`,
    },
  }
  const config = pages[path]
  setTitle(config.title)
  page(`${heading('Akuna & Co.', config.title)}<div class="page-copy">${config.content}</div>`)
}

async function verifyPayment() {
  setTitle('Payment confirmation')
  const reference = new URLSearchParams(location.search).get('reference')
  page(`${heading('Checkout', 'Verifying your payment', 'Please keep this page open while we confirm payment with Paystack.') }<p class="form-status" role="status" aria-live="polite">Checking payment status…</p>`)
  const status = main.querySelector('.form-status')
  try {
    if (!reference) throw new Error('The payment reference is missing.')
    const result = await api(`/api/payments/verify?reference=${encodeURIComponent(reference)}`)
    if (result.status === 'paid') {
      localStorage.removeItem(CART_KEY)
      updateCartCount()
      sessionStorage.removeItem('akuna-last-order')
      status.dataset.state = 'success'
      status.textContent = `Payment confirmed. Your order reference is ${result.reference}. Thank you.`
      main.querySelector('.page-heading h1').textContent = 'Payment confirmed'
      return
    }
    status.dataset.state = 'error'
    status.textContent = result.message || 'Payment is not confirmed yet. If you completed payment, contact us with your reference.'
  } catch (error) {
    status.dataset.state = 'error'
    status.textContent = `${error.message} If you completed payment, contact us and quote ${reference || 'your order reference'}.`
  }
}

function renderAdmin() {
  setTitle('Admin')
  const token = sessionStorage.getItem('akuna-admin-token')
  if (!token) {
    page(`${heading('Private area', 'Admin sign in', 'Enter the server admin token configured by the site owner.') }
      <form class="site-form" id="admin-login"><label>Admin token<input name="token" type="password" autocomplete="current-password" required></label>
      <button class="btn-primary" type="submit">Sign in</button><p class="form-status" role="status" aria-live="polite"></p></form>`)
    main.querySelector('#admin-login').addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget
      const candidate = new FormData(form).get('token')
      const status = form.querySelector('.form-status')
      try {
        await api('/api/admin/dashboard', { headers: { Authorization: `Bearer ${candidate}` } })
        sessionStorage.setItem('akuna-admin-token', candidate)
        renderAdmin()
      } catch (error) {
        status.textContent = error.message
        status.dataset.state = 'error'
      }
    })
    return
  }
  loadAdminDashboard(token)
}

async function loadAdminDashboard(token) {
  page(`${heading('Private area', 'Admin dashboard', 'Loading saved records…')}<p class="form-status" role="status" aria-live="polite">Loading…</p>`)
  try {
    const data = await api('/api/admin/dashboard', { headers: { Authorization: `Bearer ${token}` } })
    const table = (title, rows, columns) => `<section><h2 class="page-title">${esc(title)} (${rows.length})</h2><table><thead><tr>${columns.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${columns.map(([key]) => `<td>${esc(typeof row[key] === 'object' ? JSON.stringify(row[key]) : row[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></section>`
    page(`<div class="admin-panel">
      <div>${heading('Private area', 'Admin dashboard', 'Customer and order details are private. Sign out when finished.')}<button class="text-button" id="admin-logout">Sign out</button></div>
      <section><h2 class="page-title">Products &amp; prices</h2><table><thead><tr><th>Product</th><th>Price (GHS)</th><th>Active</th><th>Action</th></tr></thead><tbody>
      ${data.products.map((product) => `<tr data-product="${esc(product.id)}"><td>${esc(product.name)}</td><td><input aria-label="Price for ${esc(product.name)}" type="number" min="0" step="0.01" value="${(product.priceMinor / 100).toFixed(2)}"></td><td><input aria-label="Active ${esc(product.name)}" type="checkbox" ${product.active ? 'checked' : ''}></td><td><button class="text-button" data-save-product="${esc(product.id)}">Save</button></td></tr>`).join('')}
      </tbody></table><p class="form-status" id="admin-product-status" role="status" aria-live="polite"></p></section>
      ${table('Orders', data.orders, [['reference', 'Reference'], ['status', 'Status'], ['customer_name', 'Customer'], ['email', 'Email'], ['phone', 'Phone'], ['delivery_method', 'Delivery method'], ['delivery_address', 'Delivery address'], ['delivery_fee_minor', 'Delivery fee in pesewas'], ['total_minor', 'Total in pesewas'], ['items', 'Items'], ['created_at', 'Created']])}
      ${table('Appointments', data.appointments, [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['preferred_date', 'Preferred date'], ['message', 'Message'], ['created_at', 'Created']])}
      ${table('Contact enquiries', data.enquiries, [['name', 'Name'], ['email', 'Email'], ['subject', 'Subject'], ['message', 'Message'], ['created_at', 'Created']])}
      ${table('Newsletter consent', data.subscribers, [['email', 'Email'], ['active', 'Active'], ['consented_at', 'Consent date']])}
    </div>`, { wide: true })
    main.querySelector('#admin-logout').addEventListener('click', () => {
      sessionStorage.removeItem('akuna-admin-token')
      renderAdmin()
    })
    main.querySelectorAll('[data-save-product]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-product]')
        const status = main.querySelector('#admin-product-status')
        const amount = Number(row.querySelector('input[type="number"]').value)
        if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
          status.dataset.state = 'error'
          status.textContent = 'Enter a valid GHS price.'
          return
        }
        try {
          await api(`/api/admin/products/${encodeURIComponent(button.dataset.saveProduct)}`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ priceMinor: Math.round(amount * 100), active: row.querySelector('input[type="checkbox"]').checked }),
          })
          status.dataset.state = 'success'
          status.textContent = 'Product updated.'
        } catch (error) {
          status.dataset.state = 'error'
          status.textContent = error.message
        }
      })
    })
  } catch (error) {
    sessionStorage.removeItem('akuna-admin-token')
    page(`${heading('Private area', 'Admin sign in', error.message)}<a class="btn-primary" href="/admin">Try again</a>`)
  }
}

function initializeNavigation() {
  const header = document.querySelector('#site-header')
  const toggle = document.querySelector('.menu-toggle')
  if (toggle && header) {
    toggle.addEventListener('click', () => {
      const open = header.classList.toggle('menu-open')
      toggle.setAttribute('aria-expanded', String(open))
    })
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && header.classList.contains('menu-open')) {
        header.classList.remove('menu-open')
        toggle.setAttribute('aria-expanded', 'false')
        toggle.focus()
      }
    })
    header.querySelectorAll('.nav-center a').forEach((link) => {
      link.addEventListener('click', () => {
        header.classList.remove('menu-open')
        toggle.setAttribute('aria-expanded', 'false')
      })
    })
  }
  initializeChristmasCountdown()
  updateCartCount()
}

function initializeChristmasCountdown() {
  const timer = document.querySelector('#countdown-time')
  if (!timer) return

  const update = () => {
    const now = Date.now()
    const year = new Date(now).getUTCFullYear()
    let target = Date.UTC(year, 11, 25)
    if (now >= target + 24 * 60 * 60 * 1000) target = Date.UTC(year + 1, 11, 25)
    if (now >= target && now < target + 24 * 60 * 60 * 1000) {
      timer.textContent = 'Merry Christmas'
      timer.setAttribute('aria-label', 'Merry Christmas')
      return
    }

    const secondsLeft = Math.floor((target - now) / 1000)
    const days = Math.floor(secondsLeft / 86400)
    const hours = Math.floor((secondsLeft % 86400) / 3600)
    const minutes = Math.floor((secondsLeft % 3600) / 60)
    const seconds = secondsLeft % 60
    const pad = (value) => String(value).padStart(2, '0')
    timer.textContent = `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
    timer.setAttribute('aria-label', `${days} days, ${hours} hours, ${minutes} minutes and ${seconds} seconds until Christmas`)
  }

  update()
  window.setInterval(update, 1000)
}

async function start() {
  initializeNavigation()
  const path = location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/') {
    try {
      const products = await getProducts()
      for (const product of products) {
        const card = main.querySelector(`.category-card a[href="/products/${CSS.escape(product.slug)}"]`)
        const price = card?.closest('.category-card')?.querySelector('.category-price')
        if (price) price.textContent = money(product.priceMinor)
      }
    } catch (error) {
      console.error('Could not load product prices on the home page:', error)
    }
    await import('./main.js')
    return
  }
  if (path === '/collections') return renderCollections()
  if (path === '/cart') return renderCart()
  if (path === '/appointments' || path === '/contact' || path === '/newsletter') return renderFormPage(path.slice(1))
  if (path === '/payment/verify') return verifyPayment()
  if (path === '/admin') return renderAdmin()
  if (path.startsWith('/products/')) return renderProduct(path.slice('/products/'.length))
  if (['/about', '/services/shipping-returns', '/services/personalization', '/services/care-repair', '/privacy', '/terms'].includes(path)) {
    return renderContentPage(path)
  }
  setTitle('Page not found')
  page(`${heading('Akuna & Co.', 'Page not found', 'We could not find the page you requested.')}<a href="/" class="btn-primary">Return home</a>`)
}

start().catch((error) => {
  console.error('Page initialization failed:', error)
  page(`${heading('Akuna & Co.', 'This page could not be loaded', error.message)}<a href="/" class="btn-primary">Return home</a>`)
})
