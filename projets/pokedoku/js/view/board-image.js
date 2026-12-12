import { todayKey } from '../business/modes.js';
import { criterionLabel, typeName } from './format.js';

const CELL = 96;
const LABEL = 132;
const HEAD = 78;
const PAD = 20;
const FOOTER = 40;

const BG = '#141021';
const PANEL = '#1d1730';
const LABEL_BG = '#241d3a';
const LINE = '#3d3360';
const INK = '#f4efff';
const SOFT = '#b9aede';
const DANGER = '#ff3b5c';
const SUCCESS = '#4ee08a';

const canvasFont = (px) => `${px}px "Press Start 2P", monospace`;

// CORS keeps the canvas exportable; a picture that fails just leaves a gap.
function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function drawImageFit(ctx, image, x, y, box) {
  if (!image) return false;
  const scale = Math.min(box / image.width, box / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.drawImage(image, x + (box - width) / 2, y + (box - height) / 2, width, height);
  return true;
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';

  for (const word of String(text).split(' ')) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }

  if (line) lines.push(line);
  return lines;
}

function spriteFor(grid, placements, dataset, index) {
  const pokemonId = placements.get(index);
  const pokemon = pokemonId != null ? dataset.byId.get(pokemonId) : null;
  if (!pokemon) return null;

  const criterion = grid.criteria[Math.floor(index / grid.size)];
  const gimmick = criterion.kind === 'gimmick' && criterion.value !== 'mega' ? pokemon.gmax : '';
  return gimmick || pokemon.sprite || null;
}

async function renderBoardImage({ grid, dataset, i18n, placements, revealed = null, stamp = null }) {
  const { size } = grid;
  const width = PAD * 2 + LABEL + size * CELL;
  const height = PAD * 2 + HEAD + size * CELL + FOOTER;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  await document.fonts.load('16px "Press Start 2P"').catch(() => {});

  // Every picture is loaded at once, then drawn in place.
  const spriteUrls = [];
  for (let index = 0; index < size * size; index += 1) {
    spriteUrls[index] = spriteFor(grid, placements, dataset, index);
  }

  const [icons, sprites] = await Promise.all([
    Promise.all(grid.types.map((type) => loadImage(type.icon))),
    Promise.all(spriteUrls.map(loadImage))
  ]);

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = PANEL;
  ctx.fillRect(PAD, PAD, LABEL + size * CELL, HEAD);
  ctx.fillStyle = LABEL_BG;
  ctx.fillRect(PAD, PAD + HEAD, LABEL, size * CELL);

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const given = revealed?.has(row * size + column);
      ctx.globalAlpha = given ? 0.34 : 0.14;
      ctx.fillStyle = given ? DANGER : grid.types[column].color;
      ctx.fillRect(PAD + LABEL + column * CELL, PAD + HEAD + row * CELL, CELL, CELL);
      ctx.globalAlpha = 1;
    }
  }

  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  for (let index = 0; index <= size; index += 1) {
    const x = PAD + LABEL + index * CELL;
    const y = PAD + HEAD + index * CELL;
    ctx.beginPath();
    ctx.moveTo(x, PAD);
    ctx.lineTo(x, PAD + HEAD + size * CELL);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(PAD + LABEL + size * CELL, y);
    ctx.stroke();
  }
  ctx.strokeRect(PAD + 1, PAD + 1, LABEL + size * CELL - 2, HEAD + size * CELL - 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  grid.types.forEach((type, column) => {
    const center = PAD + LABEL + column * CELL + CELL / 2;
    drawImageFit(ctx, icons[column], center - 14, PAD + 10, 28);
    ctx.fillStyle = INK;
    ctx.font = canvasFont(9);
    ctx.fillText(typeName(type, i18n), center, PAD + HEAD - 16);
  });

  grid.criteria.forEach((criterion, row) => {
    ctx.font = canvasFont(9);
    ctx.fillStyle = SOFT;
    const lines = wrapText(ctx, criterionLabel(criterion, i18n), LABEL - 22);
    const middle = PAD + HEAD + row * CELL + CELL / 2;
    const top = middle - ((lines.length - 1) * 15) / 2;
    lines.forEach((line, index) => ctx.fillText(line, PAD + LABEL / 2, top + index * 15));
  });

  for (let index = 0; index < size * size; index += 1) {
    const row = Math.floor(index / size);
    const column = index % size;
    const x = PAD + LABEL + column * CELL;
    const y = PAD + HEAD + row * CELL;
    const drawn = drawImageFit(ctx, sprites[index], x + 8, y + 8, CELL - 16);

    if (!drawn) {
      ctx.fillStyle = LINE;
      ctx.fillRect(x + CELL / 2 - 8, y + CELL / 2 - 8, 16, 16);
    }
  }

  ctx.textAlign = 'left';
  ctx.font = canvasFont(8);
  ctx.fillStyle = SOFT;
  ctx.fillText('POKÉDOKU', PAD, height - PAD - 8);

  ctx.textAlign = 'right';
  ctx.fillText('web.jmdev.fr', width - PAD, height - PAD - 8);

  if (stamp) {
    const color = stamp === 'success' ? SUCCESS : DANGER;
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD + LABEL, PAD + HEAD, size * CELL, size * CELL);
    ctx.clip();

    ctx.translate(PAD + LABEL + (size * CELL) / 2, PAD + HEAD + (size * CELL) / 2);
    ctx.rotate(-Math.PI / 4);

    const label = i18n.t(stamp === 'success' ? 'end.success' : 'end.failed');
    ctx.font = canvasFont(Math.max(16, Math.round(CELL * 0.3)));
    const boxWidth = ctx.measureText(label).width + 40;
    const boxHeight = Math.round(CELL * 0.3) + 32;

    ctx.fillStyle = 'rgba(20, 16, 33, 0.78)';
    ctx.fillRect(-boxWidth / 2, -boxHeight / 2, boxWidth, boxHeight);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(-boxWidth / 2, -boxHeight / 2, boxWidth, boxHeight);

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(label, 0, 2);
    ctx.restore();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Empty image'))), 'image/png');
  });
}

export async function downloadBoard(options) {
  const blob = await renderBoardImage(options);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `pokedoku-${todayKey()}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
