// MediQueue Home Page interactions — strict CSP safe (no inline scripts/styles).

const header = document.getElementById('site-header');
const toTop = document.getElementById('back-to-top');
const navLinks = [...document.querySelectorAll('.mqh-nav-links .nav-link')];
const sections = navLinks
  .map((link) => {
    const id = link.getAttribute('href');
    return id && id.startsWith('#') ? document.querySelector(id) : null;
  })
  .filter(Boolean);

// Sticky header shadow & back-to-top visibility
function onScroll() {
  const y = window.scrollY;
  if (header) header.classList.toggle('scrolled', y > 16);
  if (toTop) toTop.classList.toggle('show', y > 420);

  let activeId = '#home';
  for (const section of sections) {
    if (y >= section.offsetTop - 140) activeId = `#${section.id}`;
  }
  for (const link of navLinks) {
    link.classList.toggle('active', link.getAttribute('href') === activeId);
  }
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

if (toTop) {
  toTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// Close mobile navbar after tapping a link
const mainNav = document.getElementById('mainNav');
if (mainNav) {
  for (const link of mainNav.querySelectorAll('a')) {
    link.addEventListener('click', () => {
      if (mainNav.classList.contains('show') && window.bootstrap?.Collapse) {
        window.bootstrap.Collapse.getOrCreateInstance(mainNav).hide();
      }
    });
  }
}

// Scroll reveal animations
const revealEls = document.querySelectorAll('.mqh-reveal');
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.14, rootMargin: '0px 0px -30px 0px' }
  );
  for (const el of revealEls) observer.observe(el);
} else {
  for (const el of revealEls) el.classList.add('visible');
}

// Subtle stat counter animation
const counters = document.querySelectorAll('.mqh-count');
if (counters.length > 0 && 'IntersectionObserver' in window) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const counterObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;
        const target = Number(el.dataset.target || 0);
        const suffix = el.dataset.suffix || '';
        counterObserver.unobserve(el);
        if (reduced || !Number.isFinite(target) || target <= 0) {
          el.textContent = `${target}${suffix}`;
          continue;
        }
        const duration = 700;
        const start = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          el.textContent = `${Math.round(target * eased)}${suffix}`;
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
    },
    { threshold: 0.6 }
  );
  for (const el of counters) counterObserver.observe(el);
}

// Current year in footer
const yearEl = document.getElementById('current-year');
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

// Quiet live engine health check (cookie-free, no-store)
(async () => {
  const dot = document.getElementById('footer-engine-dot');
  const text = document.getElementById('footer-engine-text');
  const heroText = document.getElementById('hero-status-text');
  try {
    const res = await fetch('/api/health/engine', {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
    });
    const body = await res.json().catch(() => null);
    const state = body?.data?.state;
    if (res.ok && state === 'ready') {
      if (text) text.textContent = 'Scheduling engine online';
      if (heroText) heroText.textContent = 'Live C++17 Priority Engine • Online';
    } else {
      if (dot) dot.classList.add('is-offline');
      if (text) text.textContent = 'Scheduling engine starting…';
    }
  } catch {
    if (dot) dot.classList.add('is-offline');
    if (text) text.textContent = 'Engine status unavailable';
  }
})();

// Quiet live active department count (public, cookie-free, no-store)
(async () => {
  const deptEl = document.getElementById('live-dept-count');
  if (!deptEl) return;
  try {
    const res = await fetch('/api/public/departments', {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
    });
    const body = await res.json().catch(() => null);
    const count = body?.data?.departments?.length;
    if (res.ok && Number.isFinite(count) && count > 0) deptEl.textContent = String(count);
    else deptEl.textContent = '6+';
  } catch {
    deptEl.textContent = '6+';
  }
})();

// Contact form validation + confirmation message (no patient data sent)
const contactForm = document.getElementById('contact-form');
const feedback = document.getElementById('contact-feedback');
if (contactForm && feedback) {
  contactForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = document.getElementById('contact-name').value.trim();
    const email = document.getElementById('contact-email').value.trim();
    const subject = document.getElementById('contact-subject').value;
    const message = document.getElementById('contact-message').value.trim();

    feedback.classList.remove('d-none', 'alert-success', 'alert-danger');
    if (!name || !email || !email.includes('@') || !subject || message.length < 5) {
      feedback.classList.add('alert-danger');
      feedback.textContent = 'Please fill in your name, a valid email address, a topic, and a short message.';
      return;
    }

    feedback.classList.add('alert-success');
    feedback.textContent = `Thank you, ${name}. Your inquiry has been recorded for our demo help desk.`;
    contactForm.reset();
  });
}
