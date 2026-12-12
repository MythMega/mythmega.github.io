export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;

    if (key === 'class') {
      node.className = value;
    } else if (key === 'text') {
      node.textContent = value;
    } else if (key === 'html') {
      node.innerHTML = value;
    } else if (key === 'style' && typeof value === 'object') {
      for (const [property, propertyValue] of Object.entries(value)) {
        node.style.setProperty(property, propertyValue);
      }
    } else if (key === 'dataset') {
      Object.assign(node.dataset, value);
    } else if (key === 'on' && typeof value === 'object') {
      for (const [event, handler] of Object.entries(value)) {
        node.addEventListener(event, handler);
      }
    } else {
      node.setAttribute(key, value === true ? '' : value);
    }
  }

  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.append(document.createTextNode(String(child)));
    } else {
      node.append(child);
    }
  }
}

export function createSprite(pokemon, className = '', alt = '', spriteUrl = null) {
  const box = el('span', { class: 'sprite-box' });

  const showFallback = () => {
    box.classList.add('is-broken');
    box.append(el('span', {
      class: 'sprite-fallback',
      text: (pokemon.fr || '?').charAt(0).toUpperCase(),
      'aria-hidden': 'true'
    }));
  };

  const source = spriteUrl || pokemon.sprite;
  if (!source) {
    showFallback();
    return box;
  }

  const image = el('img', {
    class: className,
    src: source,
    alt,
    decoding: 'async',
    draggable: 'false',
    crossorigin: 'anonymous'
  });
  image.addEventListener('error', () => {
    if (pokemon.sprite && image.getAttribute('src') !== pokemon.sprite) {
      image.src = pokemon.sprite;
      return;
    }
    image.remove();
    showFallback();
  });

  box.append(image);
  return box;
}
