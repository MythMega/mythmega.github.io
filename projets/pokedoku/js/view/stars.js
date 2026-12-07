export function initStarfield(layer) {
  if (!layer) return;

  const count = Math.round(Math.min(110, Math.max(45, window.innerWidth / 11)));
  const fragment = document.createDocumentFragment();

  for (let index = 0; index < count; index += 1) {
    const star = document.createElement('span');
    star.className = 'star';
    const size = Math.random() < 0.84 ? 2 : 3;
    star.style.left = `${(Math.random() * 100).toFixed(2)}%`;
    star.style.top = `${(Math.random() * 100).toFixed(2)}%`;
    star.style.setProperty('--star-size', `${size}px`);
    star.style.setProperty('--star-delay', `${(Math.random() * 6).toFixed(2)}s`);
    star.style.setProperty('--star-duration', `${(2.6 + Math.random() * 3.6).toFixed(2)}s`);
    fragment.append(star);
  }

  layer.append(fragment);
}
