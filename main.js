/* Site configuration — tune timing values here */
const CONFIG = {
  slideInterval: 5000,
  progressDuration: 5, // seconds — keep in sync with the .hero-progress CSS transition
  touchThreshold: 50,
  revealDelay: 50,
  initialRevealDelay: 100,
}

/* =========================================
   Header scroll effect
   ========================================= */
const header = document.getElementById('site-header')
let lastScrollY = window.scrollY

window.addEventListener('scroll', () => {
  if (!header) return
  header.classList.toggle('scrolled', window.scrollY > 50)
  if (window.scrollY > lastScrollY && window.scrollY > 100) {
    header.style.transform = 'translateY(-100%)'
  } else {
    header.style.transform = 'translateY(0)'
  }
  lastScrollY = window.scrollY
})

/* =========================================
   Hero Carousel
   ========================================= */
const slides = document.querySelectorAll('.slide')
const dots = document.querySelectorAll('.dot')
const prevBtn = document.getElementById('prev-btn')
const nextBtn = document.getElementById('next-btn')
const progress = document.getElementById('hero-progress')
let current = 0
const slideCount = slides.length
let interval

/* Lazy background loading: slides 1+ carry their image in data-bg
   and only load it when the slide is about to show. */
function loadSlideBg(slide) {
  const bg = slide.querySelector('.slide-bg')
  if (bg && bg.dataset.bg) {
    bg.style.backgroundImage = `url('${bg.dataset.bg}')`
  }
}

function resetProgress() {
  progress.style.transition = 'none'
  progress.style.width = '0%'
  void progress.offsetHeight // force reflow
  progress.style.transition = `width ${CONFIG.progressDuration}s linear`
  progress.style.width = '100%'
}

function showSlide(index) {
  slides.forEach((s, i) => {
    s.classList.toggle('active', i === index)
    s.setAttribute('aria-hidden', i === index ? 'false' : 'true')
    const reveals = s.querySelectorAll('.reveal')
    reveals.forEach((r) => r.classList.remove('active'))
    if (i === index) {
      loadSlideBg(s)
      setTimeout(() => reveals.forEach((r) => r.classList.add('active')), CONFIG.revealDelay)
    }
  })
  dots.forEach((d, i) => {
    d.classList.toggle('active', i === index)
    if (i === index) d.setAttribute('aria-current', 'true')
    else d.removeAttribute('aria-current')
  })
  current = index
  resetProgress()
  // Preload the next slide's background so rotation doesn't flash
  const next = slides[(index + 1) % slideCount]
  if (next) loadSlideBg(next)
}

function nextSlide() {
  showSlide((current + 1) % slideCount)
}
function prevSlide() {
  showSlide((current - 1 + slideCount) % slideCount)
}

dots.forEach((dot) => {
  dot.addEventListener('click', () => {
    showSlide(parseInt(dot.dataset.index))
  })
})

prevBtn.addEventListener('click', prevSlide)
nextBtn.addEventListener('click', nextSlide)

const hero = document.querySelector('.hero')

// Touch swipe support
let touchStartX = 0
hero.addEventListener('touchstart', (e) => {
  touchStartX = e.touches[0].clientX
})

hero.addEventListener('touchmove', (e) => {
  if (Math.abs(e.touches[0].clientX - touchStartX) > CONFIG.touchThreshold) e.preventDefault()
})

hero.addEventListener('touchend', (e) => {
  const touchEndX = e.changedTouches[0].clientX
  const diff = touchEndX - touchStartX
  if (Math.abs(diff) > CONFIG.touchThreshold) {
    if (diff < 0) nextSlide()
    else prevSlide()
  }
})

function startAutoplay() {
  clearInterval(interval)
  interval = setInterval(nextSlide, CONFIG.slideInterval)
}

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
hero.addEventListener('mouseenter', () => clearInterval(interval))
hero.addEventListener('mouseleave', () => {
  if (!prefersReducedMotion) startAutoplay()
})
hero.addEventListener('focusin', () => clearInterval(interval))
hero.addEventListener('focusout', () => {
  if (!prefersReducedMotion) startAutoplay()
})

setTimeout(() => {
  document.querySelectorAll('#slide-0 .reveal').forEach((r) => r.classList.add('active'))
}, CONFIG.initialRevealDelay)

// Preload slide 1's background shortly after first paint
setTimeout(() => loadSlideBg(slides[1]), CONFIG.slideInterval / 2)

resetProgress()
if (!prefersReducedMotion) startAutoplay()

/* =========================================
   Scroll Reveal Observer
   ========================================= */
const observerOptions = { threshold: 0.12, rootMargin: '0px 0px -60px 0px' }
const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) entry.target.classList.add('active')
    })
  },
  observerOptions
)

document.querySelectorAll('.reveal, .stagger-item').forEach((el, i) => {
  if (el.classList.contains('stagger-item')) {
    el.style.transitionDelay = `${i * 0.12}s`
  }
  observer.observe(el)
})

/* =========================================
   Mobile menu toggle
   ========================================= */
const menuToggle = document.querySelector('.menu-toggle')
menuToggle.addEventListener('click', () => {
  const open = header.classList.toggle('menu-open')
  menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false')
})

document.querySelectorAll('.nav-center a').forEach((link) => {
  link.addEventListener('click', () => {
    header.classList.remove('menu-open')
    menuToggle.setAttribute('aria-expanded', 'false')
  })
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && header.classList.contains('menu-open')) {
    header.classList.remove('menu-open')
    menuToggle.setAttribute('aria-expanded', 'false')
    menuToggle.focus()
  }
})

document.getElementById('copyright-year').textContent = new Date().getFullYear()
