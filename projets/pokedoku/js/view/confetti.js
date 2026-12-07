const COLORS = ['#ffd23f', '#ff5c7a', '#8fd3ff', '#7ff0a8', '#b48cff', '#ffffff', '#ff9f45'];

export function burstConfetti(container) {
  if (!container) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);

  const context = canvas.getContext('2d');
  if (!context) {
    canvas.remove();
    return;
  }

  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const width = window.innerWidth;
  const height = window.innerHeight;

  function resize() {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  resize();

  const originX = width / 2;
  const originY = height * 0.4;
  const count = reducedMotion ? 48 : 190;
  const duration = reducedMotion ? 1400 : 4000;

  const particles = Array.from({ length: count }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = (reducedMotion ? 3 : 6) + Math.random() * (reducedMotion ? 5 : 13);
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.5,
      size: 3 + Math.random() * 6,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      rotation: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 0.3,
      delay: reducedMotion ? 0 : Math.random() * 120
    };
  });

  const gravity = reducedMotion ? 0.16 : 0.27;
  const drag = 0.992;
  const start = performance.now();

  function frame(now) {
    const elapsed = now - start;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    for (const particle of particles) {
      if (elapsed < particle.delay) continue;
      particle.vx *= drag;
      particle.vy = particle.vy * drag + gravity;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.spin;

      const fade = Math.max(0, 1 - Math.max(0, elapsed - duration * 0.72) / (duration * 0.28));
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.rotation);
      context.globalAlpha = fade;
      context.fillStyle = particle.color;
      context.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size);
      context.restore();
    }

    if (elapsed < duration) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  }

  requestAnimationFrame(frame);
}
