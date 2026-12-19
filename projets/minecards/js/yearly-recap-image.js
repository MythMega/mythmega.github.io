/**
 * yearly-recap-image.js - renders the downloadable picture of a Block Recap.
 *
 * The page stays the source of truth: this module only turns the data it already has into a
 * 1200x1500 PNG, so the exported picture always follows the selected year, the active language
 * and the active tab. Every image is drawn with smoothing disabled, like the pixel art of the
 * page, so an avatar never turns into a blurred rectangle.
 */

import i18n from './utils/I18n.js';
import { getRarityLabel } from './classes/Card.js';
import {
  rarityBars as setRarityBars,
  layoutBars as setLayoutBars,
  totalCardsOfSets,
  favoriteMetaText,
  devCards,
} from './yearly-recap-minecards.js';

/** Width of the exported picture, in pixels. */
const WIDTH = 1200;

/** Height of the exported picture, in pixels. */
const HEIGHT = 1500;

/** Margin kept around every block of the picture. */
const PADDING = 72;

/** Font stack shared by every text drawn in the picture. */
const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

/** Palette of the exported picture. */
const COLORS = Object.freeze({
  backgroundTop: '#1a1230',
  backgroundBottom: '#0b0b12',
  text: '#f7f3ff',
  muted: '#b7b7c8',
  gold: '#ffcf6b',
  orange: '#ff9d3c',
  pink: '#ff6a9c',
  purple: '#9d7bff',
  panel: 'rgba(255, 255, 255, 0.055)',
  panelBorder: 'rgba(255, 255, 255, 0.13)',
  track: 'rgba(255, 255, 255, 0.09)',
});

/**
 * Formats a counter for the active language.
 *
 * @param {unknown} value - Value to print.
 * @returns {string} The formatted counter.
 */
function formatNumber(value) {
  return new Intl.NumberFormat(i18n.getLang() || undefined).format(
    Math.max(0, Math.trunc(Number(value) || 0))
  );
}

/**
 * Formats a UTC day for the active language.
 *
 * @param {string} day - `YYYY-MM-DD`.
 * @returns {string} The readable day, or the raw day.
 */
function formatDay(day) {
  const text = typeof day === 'string' ? day.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  try {
    return i18n.formatUtcDay(text);
  } catch {
    return text;
  }
}

/**
 * Formats the period printed under the title.
 *
 * @param {{from: string, to: string}|null|undefined} period - Covered period.
 * @returns {string} The readable period, or an empty string.
 */
function formatPeriod(period) {
  if (!period || !period.from || !period.to) return '';
  if (period.from === period.to) {
    return i18n.t('recap.period.single', { date: formatDay(period.from) });
  }
  return i18n.t('recap.period', {
    from: formatDay(period.from),
    to: formatDay(period.to),
  });
}

/**
 * Draws a rounded rectangle path.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {number} x - Left edge.
 * @param {number} y - Top edge.
 * @param {number} width - Rectangle width.
 * @param {number} height - Rectangle height.
 * @param {number} radius - Corner radius.
 * @returns {void}
 */
function roundedRect(ctx, x, y, width, height, radius) {
  const safe = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + safe, y);
  ctx.lineTo(x + width - safe, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safe);
  ctx.lineTo(x + width, y + height - safe);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safe, y + height);
  ctx.lineTo(x + safe, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safe);
  ctx.lineTo(x, y + safe);
  ctx.quadraticCurveTo(x, y, x + safe, y);
  ctx.closePath();
}

/**
 * Draws a translucent panel.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {number} x - Left edge.
 * @param {number} y - Top edge.
 * @param {number} width - Panel width.
 * @param {number} height - Panel height.
 * @param {number} [radius=20] - Corner radius.
 * @returns {void}
 */
function drawPanel(ctx, x, y, width, height, radius = 20) {
  roundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = COLORS.panel;
  ctx.fill();
  ctx.strokeStyle = COLORS.panelBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/**
 * Loads one image without ever rejecting the whole export.
 *
 * @param {string} source - Image source.
 * @returns {Promise<HTMLImageElement|null>} The loaded image, or null.
 */
function loadImage(source) {
  return new Promise((resolve) => {
    if (typeof source !== 'string' || source.trim() === '') {
      resolve(null);
      return;
    }
    const image = new Image();
    image.decoding = 'async';
    if (/^https?:/i.test(source)) image.crossOrigin = 'anonymous';
    image.addEventListener('load', () => resolve(image));
    image.addEventListener('error', () => resolve(null));
    image.src = source;
  });
}

/**
 * Draws the background of the picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {number} [height=HEIGHT] - Picture height.
 * @returns {void}
 */
function drawBackground(ctx, height = HEIGHT) {
  const background = ctx.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, COLORS.backgroundTop);
  background.addColorStop(1, COLORS.backgroundBottom);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, height);

  [
    { x: 120, y: 100, radius: 430, color: 'rgba(255, 176, 59, 0.18)' },
    { x: 1020, y: 260, radius: 500, color: 'rgba(157, 123, 255, 0.18)' },
    { x: 620, y: 1180, radius: 460, color: 'rgba(0, 224, 255, 0.08)' },
  ].forEach(({ x, y, radius, color }) => {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, height);
  });
}

/**
 * Draws a circular avatar with its level ring.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {HTMLImageElement|null} image - Avatar, or null to draw the initial.
 * @param {{cx: number, cy: number, radius: number, progress: number, level: number|null,
 *   name: string}} options - Placement and identity.
 * @returns {void}
 */
function drawAvatar(ctx, image, { cx, cy, radius, progress, level, name }) {
  const safeProgress = Math.max(0, Math.min(Number(progress) || 0, 1));

  ctx.beginPath();
  ctx.arc(cx, cy, radius + 9, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.lineWidth = 8;
  ctx.stroke();

  if (safeProgress > 0) {
    const ring = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    ring.addColorStop(0, COLORS.gold);
    ring.addColorStop(1, COLORS.orange);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * safeProgress);
    ctx.strokeStyle = ring;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  if (image) {
    ctx.drawImage(image, cx - radius, cy - radius, radius * 2, radius * 2);
  } else {
    const fallback = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    fallback.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
    fallback.addColorStop(1, 'rgba(255, 255, 255, 0.05)');
    ctx.fillStyle = fallback;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.fillStyle = COLORS.text;
    ctx.font = `800 ${Math.round(radius * 0.95)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name || '?').slice(0, 1).toUpperCase(), cx, cy + 3);
  }
  ctx.restore();

  if (Number.isInteger(level) && level > 0) {
    const bx = cx + radius * 0.68;
    const by = cy + radius * 0.68;
    ctx.beginPath();
    ctx.arc(bx, by, 25, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1205';
    ctx.fill();
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#ffe6a7';
    ctx.font = `800 20px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(level), bx, by + 1);
  }
}

/**
 * Draws the title block of the picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {{year: number, kicker: string, period: string}} options - Header content.
 * @returns {void}
 */
function drawHeader(ctx, { year, kicker, period }) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `800 18px ${FONT}`;
  ctx.fillText('MINECARDS', PADDING, 70);

  ctx.fillStyle = COLORS.text;
  ctx.font = `800 68px ${FONT}`;
  const title = i18n.t('recap.title');
  ctx.fillText(title, PADDING, 148);
  const titleWidth = ctx.measureText(title).width;
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(String(year), PADDING + titleWidth + 18, 148);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `700 18px ${FONT}`;
  ctx.fillText(kicker.toUpperCase(), PADDING, 198);

  ctx.fillStyle = COLORS.text;
  ctx.font = `500 22px ${FONT}`;
  ctx.fillText(period, PADDING, 238);

  const line = ctx.createLinearGradient(PADDING, 0, WIDTH - PADDING, 0);
  line.addColorStop(0, 'rgba(255, 207, 107, 0.65)');
  line.addColorStop(1, 'rgba(157, 123, 255, 0.05)');
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PADDING, 270);
  ctx.lineTo(WIDTH - PADDING, 270);
  ctx.stroke();
}

/**
 * Draws the player profile panel.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {{name: string, title: string, avatar: string, level: object|null}} profile - Identity.
 * @returns {Promise<void>} Resolves once the panel is drawn.
 */
async function drawProfile(ctx, { name, title, avatar, level }) {
  const x = PADDING;
  const y = 310;
  const width = WIDTH - PADDING * 2;
  drawPanel(ctx, x, y, width, 230, 24);

  const image = await loadImage(avatar);
  drawAvatar(ctx, image, {
    cx: x + 118,
    cy: y + 115,
    radius: 76,
    progress: level?.progress ?? 0,
    level: level?.level ?? null,
    name,
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 15px ${FONT}`;
  ctx.fillText(i18n.t('recap.profile.eyebrow').toUpperCase(), x + 238, y + 58);

  ctx.fillStyle = COLORS.text;
  ctx.font = `800 44px ${FONT}`;
  ctx.fillText(name, x + 238, y + 116, width - 280);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 24px ${FONT}`;
  ctx.fillText(title, x + 238, y + 158, width - 280);

  if (Number.isInteger(level?.level) && level.level > 0) {
    ctx.fillStyle = COLORS.gold;
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText(i18n.t('recap.profile.level', { level: level.level }), x + 238, y + 196);
  }
}

/**
 * Draws one stat card.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {{label: string, value: string|number}} stat - Stat content.
 * @param {number} x - Left edge.
 * @param {number} y - Top edge.
 * @param {number} width - Card width.
 * @param {number} height - Card height.
 * @returns {void}
 */
function drawStat(ctx, stat, x, y, width, height) {
  drawPanel(ctx, x, y, width, height, 18);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.text;
  const valueSize = width < 220 ? 32 : 38;
  ctx.font = `800 ${valueSize}px ${FONT}`;
  const value = typeof stat.value === 'string' ? stat.value : formatNumber(stat.value);
  const compact = width < 220;
  ctx.fillText(value, x + (compact ? 16 : 22), y + (compact ? 54 : 58), width - (compact ? 32 : 44));
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 ${compact ? 15 : 17}px ${FONT}`;
  ctx.fillText(stat.label, x + (compact ? 16 : 22), y + (compact ? 86 : 91), width - (compact ? 32 : 44));
}

/**
 * Draws a grid of stats.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {Array<{label: string, value: string|number}>} stats - Stats to draw.
 * @param {number} y - Top edge.
 * @returns {void}
 */
function drawStats(ctx, stats, y, { columns = 3, cardHeight = 124 } = {}) {
  const gap = 18;
  const width = WIDTH - PADDING * 2;
  const cardWidth = (width - gap * (columns - 1)) / columns;
  stats.forEach((stat, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    drawStat(
      ctx,
      stat,
      PADDING + column * (cardWidth + gap),
      y + row * (cardHeight + gap),
      cardWidth,
      cardHeight
    );
  });
}

/**
 * Draws the public picture of a friend in a circle, or the initial of the name without one.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {HTMLImageElement|null} image - Public avatar, or null.
 * @param {{cx: number, cy: number, radius: number, name: string}} options - Circle and identity.
 * @returns {void}
 */
function drawFriendPhoto(ctx, image, { cx, cy, radius, name }) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  if (image) {
    // `buildRecapShareImage` already turned the smoothing off for the whole canvas.
    ctx.drawImage(image, cx - radius, cy - radius, radius * 2, radius * 2);
  } else {
    const fallback = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    fallback.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    fallback.addColorStop(1, 'rgba(255, 255, 255, 0.06)');
    ctx.fillStyle = fallback;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.fillStyle = COLORS.text;
    ctx.font = `800 ${Math.round(radius * 0.95)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name || '?').slice(0, 1).toUpperCase(), cx, cy + 2);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

/**
 * Draws the best friends: the podium on the left, the two honourable mentions on its right.
 *
 * Both columns share the height of the three podium rows, so five friends fit the space the three
 * used to take. Each row shows the public picture of the friend, or the initial of the name when
 * the picture is unknown (an older shared document carries no profile).
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {Array<{name: string, xp: number, avatar?: string}>} friends - Ranked friends.
 * @param {number} y - Top edge.
 * @returns {Promise<void>} Resolves once the block is drawn.
 */
async function drawFriends(ctx, friends, y) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 16px ${FONT}`;
  ctx.fillText(i18n.t('recap.share.friends').toUpperCase(), PADDING, y);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING, y + 18);
  ctx.lineTo(WIDTH - PADDING, y + 18);
  ctx.stroke();

  const ranked = Array.isArray(friends) ? friends.slice(0, 5) : [];
  if (ranked.length === 0) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 22px ${FONT}`;
    ctx.fillText(i18n.t('recap.share.noFriends'), PADDING, y + 64);
    return;
  }

  const photos = await Promise.all(ranked.map((friend) => loadImage(friend.avatar)));
  const width = WIDTH - PADDING * 2;
  const gap = 52;
  const leftWidth = Math.round((width - gap) * 0.62);
  const rightX = PADDING + leftWidth + gap;
  const rightWidth = width - leftWidth - gap;

  ranked.slice(0, 3).forEach((friend, index) => {
    const rowY = y + 64 + index * 56;
    const cx = PADDING + 24;
    const cy = rowY - 9;
    drawFriendPhoto(ctx, photos[index], { cx, cy, radius: 22, name: friend.name });

    ctx.beginPath();
    ctx.arc(cx - 17, cy + 15, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1205';
    ctx.fill();
    ctx.strokeStyle = index === 0 ? COLORS.gold : COLORS.panelBorder;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = index === 0 ? COLORS.gold : COLORS.muted;
    ctx.font = `800 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), cx - 17, cy + 16);

    // The name is measured against the real width of the score, so a long score of a long year
    // ("+12 345 friendship XP") can never be written over the pseudo.
    const score = i18n.t('recap.friends.score', { xp: formatNumber(friend.xp) });
    ctx.font = `800 23px ${FONT}`;
    const scoreWidth = ctx.measureText(score).width;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 25px ${FONT}`;
    ctx.fillText(
      friend.name,
      PADDING + 62,
      rowY,
      Math.max(90, leftWidth - 62 - scoreWidth - 24)
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.gold;
    ctx.font = `800 23px ${FONT}`;
    ctx.fillText(score, PADDING + leftWidth, rowY);
  });

  const honors = ranked.slice(3);
  if (honors.length === 0) return;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `700 15px ${FONT}`;
  ctx.fillText(i18n.t('recap.friends.honors').toUpperCase(), rightX, y + 56);

  honors.forEach((friend, index) => {
    const rowY = y + 100 + index * 52;
    const cx = rightX + 18;
    const cy = rowY - 8;
    drawFriendPhoto(ctx, photos[index + 3], { cx, cy, radius: 18, name: friend.name });

    ctx.beginPath();
    ctx.arc(cx - 13, cy + 12, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1205';
    ctx.fill();
    ctx.strokeStyle = COLORS.panelBorder;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.font = `800 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 4), cx - 13, cy + 13);

    const score = i18n.t('recap.friends.honorScore', { xp: formatNumber(friend.xp) });
    ctx.textAlign = 'left';
    ctx.font = `700 18px ${FONT}`;
    const scoreWidth = ctx.measureText(score).width;

    ctx.fillStyle = COLORS.text;
    ctx.font = `700 21px ${FONT}`;
    ctx.fillText(
      friend.name,
      rightX + 46,
      cy,
      Math.max(60, rightWidth - 46 - scoreWidth - 16)
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.gold;
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText(score, rightX + rightWidth, cy);
  });
}

/**
 * Draws a compact horizontal bar group.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {{x: number, y: number, width: number, title: string,
 *   entries: Array<{label: string, value: number}>, rowSpacing?: number}} group - Group content.
 * @returns {void}
 */
function drawBarGroup(ctx, { x, y, width, title, entries, rowSpacing = 44 }) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 16px ${FONT}`;
  ctx.fillText(title.toUpperCase(), x, y);

  if (entries.length === 0) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 20px ${FONT}`;
    ctx.fillText(i18n.t('recap.global.noData'), x, y + 52);
    return;
  }

  const max = Math.max(...entries.map((entry) => entry.value), 1);
  entries.slice(0, 6).forEach((entry, index) => {
    const rowY = y + 42 + index * rowSpacing;
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 19px ${FONT}`;
    ctx.fillText(entry.label, x, rowY);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 19px ${FONT}`;
    ctx.fillText(formatNumber(entry.value), x + width, rowY);

    ctx.fillStyle = COLORS.track;
    roundedRect(ctx, x, rowY + 8, width, 7, 4);
    ctx.fill();
    const fill = Math.max(2, (entry.value / max) * width);
    const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
    gradient.addColorStop(0, COLORS.orange);
    gradient.addColorStop(1, COLORS.pink);
    ctx.fillStyle = gradient;
    roundedRect(ctx, x, rowY + 8, fill, 7, 4);
    ctx.fill();
  });
}

/**
 * Turns a rarity map into sorted bar entries.
 *
 * @param {Record<string, number>} map - Counts per rarity.
 * @returns {Array<{label: string, value: number}>} The bars, highest first.
 */
function rarityBars(map) {
  return Object.entries(map ?? {})
    .map(([rarity, value]) => ({
      label: getRarityLabel(Number(rarity), (key) => i18n.t(key)),
      value: Math.max(0, Math.trunc(Number(value) || 0)),
    }))
    .filter((entry) => entry.value > 0)
    .sort((left, right) => right.value - left.value);
}

/**
 * Turns a `{ blockId: count }` map into sorted bar entries.
 *
 * @param {Record<string, number>} map - Counts per block kind.
 * @param {Map<string, string>|Record<string, string>|null|undefined} names - Localized names.
 * @returns {Array<{label: string, value: number}>} The bars, highest first.
 */
function blockBars(map, names) {
  const lookup = names instanceof Map ? names : new Map(Object.entries(names ?? {}));
  return Object.entries(map ?? {})
    .map(([id, value]) => {
      const fallback = id.split('.').pop() || id;
      const label = lookup.get(id) ?? fallback.charAt(0).toUpperCase() + fallback.slice(1);
      return { label, value: Math.max(0, Math.trunc(Number(value) || 0)) };
    })
    .filter((entry) => entry.value > 0)
    .sort((left, right) => right.value - left.value);
}

/**
 * Draws the footer with the public link.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {number} [height=HEIGHT] - Picture height.
 * @returns {void}
 */
function drawFooter(ctx, height = HEIGHT) {
  const width = WIDTH - PADDING * 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING, height - 150);
  ctx.lineTo(WIDTH - PADDING, height - 150);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 18px ${FONT}`;
  ctx.fillText(i18n.t('recap.share.footer'), WIDTH / 2, height - 102);

  ctx.fillStyle = COLORS.gold;
  ctx.font = `800 26px ${FONT}`;
  ctx.fillText(i18n.t('recap.share.link'), WIDTH / 2, height - 62, width);
}

/**
 * Draws the personal recap.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {object} data - Personal export data.
 * @param {{height: number, giftY: number|null}} layout - Picture layout.
 * @returns {Promise<void>} Resolves once the picture is drawn.
 */
async function drawPersonal(ctx, data, layout) {
  const profile = data.profile ?? {};
  const name = profile.name || i18n.t('recap.profile.anonymous');
  const title = profile.title || i18n.t('recap.profile.noTitle');
  const counters = data.counters ?? {};
  drawHeader(ctx, {
    year: data.year,
    kicker: i18n.t('recap.share.personalKicker'),
    period: formatPeriod(data.period),
  });
  await drawProfile(ctx, {
    name,
    title,
    avatar: profile.avatar ?? '',
    level: data.level ?? null,
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 18px ${FONT}`;
  ctx.fillText(i18n.t('recap.personal.heroCaption').toUpperCase(), PADDING, 626);

  const boosters = formatNumber(counters.boosters);
  const boostersGradient = ctx.createLinearGradient(PADDING, 640, PADDING + 520, 770);
  boostersGradient.addColorStop(0, '#fff7d6');
  boostersGradient.addColorStop(0.55, '#ffb03b');
  boostersGradient.addColorStop(1, '#ff6a9c');
  ctx.fillStyle = boostersGradient;
  ctx.font = `800 158px ${FONT}`;
  ctx.fillText(boosters, PADDING, 770, WIDTH - PADDING * 2);

  ctx.fillStyle = COLORS.text;
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText(i18n.t('recap.personal.boosters'), PADDING, 812);

  drawStats(ctx, [
    { label: i18n.t('recap.personal.kpi.blocks'), value: counters.blocks },
    { label: i18n.t('recap.personal.kpi.trades'), value: counters.trades },
    { label: i18n.t('recap.personal.kpi.likes'), value: counters.likesSent },
    { label: i18n.t('recap.personal.kpi.godpacks'), value: counters.godpacks },
    { label: i18n.t('recap.personal.kpi.cards'), value: counters.distinctCards },
    { label: i18n.t('recap.personal.kpi.picks'), value: counters.picks },
  ], 866);

  await drawFriends(ctx, Array.isArray(data.friends) ? data.friends : [], 1150);
  if (layout?.giftY !== null && layout?.giftY !== undefined) {
    drawGiftCodes(ctx, data.giftCodes, layout.giftY);
  }
  drawFooter(ctx, layout?.height ?? HEIGHT);
}

/**
 * Draws the global recap.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {object} data - Global export data.
 * @param {{height: number, giftY: number|null}} layout - Picture layout.
 * @returns {void}
 */
function drawGlobal(ctx, data, layout) {
  const users = data.recap?.users ?? {};
  const trades = data.recap?.trades ?? {};
  const likes = data.recap?.likes ?? {};
  const boosters = data.recap?.boosters ?? {};
  const picks = data.recap?.friendPicks ?? {};
  const minePicks = data.recap?.minePicks && typeof data.recap.minePicks === 'object'
    ? data.recap.minePicks
    : null;
  const blocks = data.recap?.blocks && typeof data.recap.blocks === 'object'
    ? data.recap.blocks
    : null;
  const points = data.recap?.points && typeof data.recap.points === 'object'
    ? data.recap.points
    : null;
  const trophies = data.recap?.trophies && typeof data.recap.trophies === 'object'
    ? data.recap.trophies
    : null;
  const tiles = [
    { label: i18n.t('recap.global.users'), value: users.total },
    { label: i18n.t('recap.global.newUsers'), value: users.new },
    { label: i18n.t('recap.global.trades'), value: trades.total },
    { label: i18n.t('recap.global.likes'), value: likes.sent },
    { label: i18n.t('recap.global.boosters'), value: boosters.total },
    { label: i18n.t('recap.global.picks'), value: picks.total },
  ];
  if (minePicks) tiles.push({ label: i18n.t('recap.global.minePicks'), value: minePicks.total });
  if (blocks) tiles.push({ label: i18n.t('recap.global.blocks'), value: blocks.total });
  if (points) tiles.push({ label: i18n.t('recap.global.points'), value: points.total });
  if (trophies) tiles.push({ label: i18n.t('recap.global.trophies'), value: trophies.total });

  drawHeader(ctx, {
    year: data.year,
    kicker: i18n.t('recap.share.globalKicker'),
    period: formatPeriod(data.period),
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 18px ${FONT}`;
  ctx.fillText(i18n.t('recap.share.stats').toUpperCase(), PADDING, 350);

  // Up to ten tiles fit in two rows of five down to y=634 (112px per card, 18px gap).
  drawStats(ctx, tiles, 392, { columns: 5, cardHeight: 112 });

  // The godpack count is a part of the booster total, on the free line under the tiles. A year
  // published before the counter existed has no `godpacks`, and the line is left out.
  if (Number.isFinite(Number(boosters.godpacks))) {
    ctx.fillStyle = COLORS.gold;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(
      i18n.t('recap.global.godpacksLine', {
        count: formatNumber(Math.max(0, Math.trunc(Number(boosters.godpacks)))),
      }),
      PADDING,
      682,
      WIDTH - PADDING * 2
    );
  }

  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.font = `800 280px ${FONT}`;
  ctx.fillText(String(data.year), WIDTH / 2, 1300);
  ctx.restore();

  const gap = 48;
  const columnWidth = (WIDTH - PADDING * 2 - gap) / 2;
  const leftX = PADDING;
  const rightX = PADDING + columnWidth + gap;
  const barGroups = [
    {
      x: leftX,
      y: 724,
      width: columnWidth,
      title: i18n.t('recap.global.byRarity'),
      entries: rarityBars(trades.byRarity),
    },
    {
      x: rightX,
      y: 724,
      width: columnWidth,
      title: i18n.t('recap.global.picksByRarity'),
      entries: rarityBars(picks.byRarity),
    },
    {
      x: leftX,
      y: 1004,
      width: columnWidth,
      title: i18n.t('recap.global.minePicksByRarity'),
      entries: rarityBars(minePicks?.byRarity),
    },
    {
      x: rightX,
      y: 1004,
      width: columnWidth,
      title: i18n.t('recap.global.blocksByKind'),
      entries: blockBars(blocks?.byKind, data.blockNames),
    },
  ];
  barGroups.forEach((group) => {
    drawBarGroup(ctx, { ...group, rowSpacing: 38 });
  });

  if (layout?.giftY !== null && layout?.giftY !== undefined) {
    drawGiftCodes(ctx, data.giftCodes, layout.giftY);
  }
  drawFooter(ctx, layout?.height ?? HEIGHT);
}


/**
 * Computes the fixed height of a personal or global picture and the position of its gift panel.
 *
 * @param {object} data - Export data.
 * @returns {{height: number, giftY: number|null}} The picture layout.
 */
function layoutFixedRecap(data) {
  const giftCodes = Array.isArray(data?.giftCodes) ? data.giftCodes : [];
  if (giftCodes.length === 0) return { height: HEIGHT, giftY: null };
  return { height: HEIGHT + 96, giftY: HEIGHT - 150 + 8 };
}

/**
 * Returns the height of one set panel in the Minecards picture.
 *
 * @param {object} set - Set statistics.
 * @returns {number} Panel height in pixels.
 */
function setPanelHeight(set) {
  const translate = (key) => i18n.t(key);
  const rows = Math.max(
    1,
    setRarityBars(set?.rarity, translate).length,
    setLayoutBars(set?.layouts, translate).length
  );
  return 126 + rows * 30;
}

/**
 * Returns the height of the timeline panel in the Minecards picture.
 *
 * @param {number} count - Number of major versions.
 * @returns {number} Panel height in pixels.
 */
function timelinePanelHeight(count) {
  return 40 + Math.max(1, count) * 46;
}

/**
 * Computes the vertical layout of the Minecards picture and its total height.
 *
 * @param {object} data - Minecards export data.
 * @returns {{height: number, kpiY: number, setsTitleY: number, setsY: number,
 *   setHeights: Array<number>, favoritesTitleY: number, favoritesY: number,
 *   devTitleY: number, devY: number, timelineTitleY: number, timelineY: number,
 *   timelineHeight: number, giftY: number|null}} The layout.
 */
function layoutMinecards(data) {
  const sets = Array.isArray(data.sets) ? data.sets : [];
  const timeline = Array.isArray(data.dev?.timeline) ? data.dev.timeline : [];
  const giftCodes = Array.isArray(data.giftCodes) ? data.giftCodes : [];
  const setHeights = sets.map(setPanelHeight);
  let y = 310;

  const kpiY = y;
  y += 112 + 26;
  const setsTitleY = y;
  y += 26;
  const setsY = y;
  if (sets.length === 0) {
    y += 54 + 22;
  } else {
    y += setHeights.reduce((sum, height) => sum + height, 0) + 16 * (sets.length - 1) + 22;
  }
  const favoritesTitleY = y;
  y += 26;
  const favoritesY = y;
  y += 380 + 28;
  const devTitleY = y;
  y += 26;
  const devY = y;
  y += 112 + 28;
  const timelineTitleY = y;
  y += 26;
  const timelineY = y;
  const timelineHeight = timelinePanelHeight(timeline.length);
  y += timelineHeight + 20;
  const giftY = giftCodes.length > 0 ? y : null;
  if (giftY !== null) y += 76 + 20;

  return {
    height: Math.max(HEIGHT, y + 190),
    kpiY,
    setsTitleY,
    setsY,
    setHeights,
    favoritesTitleY,
    favoritesY,
    devTitleY,
    devY,
    timelineTitleY,
    timelineY,
    timelineHeight,
    giftY,
  };
}

/**
 * Draws a gold uppercase section label.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {string} text - Label text.
 * @param {number} x - Left edge.
 * @param {number} y - Baseline.
 * @returns {void}
 */
function drawSectionLabel(ctx, text, x, y) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 16px ${FONT}`;
  ctx.fillText(text.toUpperCase(), x, y);
}

/**
 * Draws a compact bar column inside a set panel.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {{x: number, y: number, width: number, title: string,
 *   entries: Array<{label: string, value: number}>}} group - Group content.
 * @returns {void}
 */
function drawMiniBars(ctx, { x, y, width, title, entries }) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `700 13px ${FONT}`;
  ctx.fillText(title.toUpperCase(), x, y);
  if (entries.length === 0) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillText(i18n.t('recap.minecards.sets.empty'), x, y + 34);
    return;
  }
  const max = Math.max(...entries.map((entry) => entry.value), 1);
  entries.forEach((entry, index) => {
    const rowY = y + 28 + index * 30;
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillText(entry.label, x, rowY);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 16px ${FONT}`;
    ctx.fillText(formatNumber(entry.value), x + width, rowY);

    ctx.fillStyle = COLORS.track;
    roundedRect(ctx, x, rowY + 7, width, 6, 3);
    ctx.fill();
    const fill = Math.max(2, (entry.value / max) * width);
    const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
    gradient.addColorStop(0, COLORS.orange);
    gradient.addColorStop(1, COLORS.pink);
    ctx.fillStyle = gradient;
    roundedRect(ctx, x, rowY + 7, fill, 6, 3);
    ctx.fill();
  });
}

/**
 * Draws one set panel of the Minecards picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {object} set - Set statistics.
 * @param {number} x - Left edge.
 * @param {number} y - Top edge.
 * @param {number} width - Panel width.
 * @param {number} height - Panel height.
 * @returns {void}
 */
function drawSetPanel(ctx, set, x, y, width, height) {
  drawPanel(ctx, x, y, width, height, 18);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.text;
  ctx.font = `800 25px ${FONT}`;
  ctx.fillText(set.name || set.id || '', x + 20, y + 36, width - 140);

  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `800 15px ${FONT}`;
  ctx.fillText(String(set.id || '').toUpperCase(), x + width - 20, y + 34);

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 16px ${FONT}`;
  ctx.fillText(
    `${i18n.t('recap.minecards.sets.released', {
      date: formatDay(set.releaseDate),
    })} · ${i18n.t('recap.minecards.sets.cards', { count: formatNumber(set.total) })}`,
    x + 20,
    y + 62,
    width - 40
  );

  const groupWidth = (width - 64) / 2;
  const groupY = y + 96;
  drawMiniBars(ctx, {
    x: x + 20,
    y: groupY,
    width: groupWidth,
    title: i18n.t('recap.minecards.rarityTitle'),
    entries: setRarityBars(set.rarity, (key) => i18n.t(key)),
  });
  drawMiniBars(ctx, {
    x: x + 44 + groupWidth,
    y: groupY,
    width: groupWidth,
    title: i18n.t('recap.minecards.layoutTitle'),
    entries: setLayoutBars(set.layouts, (key) => i18n.t(key)),
  });
}

/**
 * Draws a card art in a rounded frame, or its initial when the image is missing.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {HTMLImageElement|null} image - Loaded art.
 * @param {string} name - Card name used as fallback.
 * @param {number} x - Left edge.
 * @param {number} y - Top edge.
 * @param {number} width - Frame width.
 * @param {number} height - Frame height.
 * @returns {void}
 */
function drawCardArt(ctx, image, name, x, y, width, height) {
  ctx.save();
  roundedRect(ctx, x, y, width, height, 12);
  ctx.clip();
  if (image) {
    ctx.drawImage(image, x, y, width, height);
  } else {
    const fallback = ctx.createLinearGradient(x, y, x + width, y + height);
    fallback.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    fallback.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
    ctx.fillStyle = fallback;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = COLORS.text;
    ctx.font = `800 ${Math.round(Math.min(width, height) * 0.32)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name || '?').slice(0, 1).toUpperCase(), x + width / 2, y + height / 2);
  }
  ctx.restore();

  roundedRect(ctx, x, y, width, height, 12);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

/**
 * Draws the five favourite cards of the Minecards picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {Array<object>} favorites - Ranked favourite cards.
 * @param {{favoritesY: number}} layout - Picture layout.
 * @returns {Promise<void>} Resolves once the block is drawn.
 */
async function drawMinecardsFavorites(ctx, favorites, layout) {
  const x = PADDING;
  const y = layout.favoritesY;
  const width = WIDTH - PADDING * 2;
  drawPanel(ctx, x, y, width, 380, 20);

  const ranked = Array.isArray(favorites) ? favorites.slice(0, 5) : [];
  if (ranked.length === 0) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 20px ${FONT}`;
    ctx.fillText(i18n.t('recap.minecards.favorites.empty'), x + 22, y + 54);
    return;
  }

  const images = await Promise.all(ranked.map((favorite) => loadImage(favorite.image)));
  const top = ranked[0];
  const featureX = x + 22;
  const featureWidth = 200;
  const featureHeight = (featureWidth * 500) / 360;
  drawCardArt(ctx, images[0], top.name, featureX, y + 18, featureWidth, featureHeight);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.gold;
  ctx.font = `800 14px ${FONT}`;
  ctx.fillText(
    i18n.t('recap.minecards.favorites.rank', { rank: top.rank }).toUpperCase(),
    featureX,
    y + 334
  );
  ctx.fillStyle = COLORS.text;
  ctx.font = `700 21px ${FONT}`;
  ctx.fillText(top.name, featureX, y + 358, 270);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 15px ${FONT}`;
  ctx.fillText(favoriteMetaText(top, (key) => i18n.t(key)), featureX, y + 376, 270);

  const others = ranked.slice(1);
  if (others.length === 0) return;
  const startX = x + 306;
  const available = x + width - 20 - startX;
  const gap = 12;
  const cardWidth = Math.min(250, (available - gap * (others.length - 1)) / others.length);
  const cardHeight = (cardWidth * 500) / 360;
  others.forEach((favorite, index) => {
    const cardX = startX + index * (cardWidth + gap);
    const cardY = y + 20;
    drawCardArt(ctx, images[index + 1], favorite.name, cardX, cardY, cardWidth, cardHeight);
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.gold;
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText(
      i18n.t('recap.minecards.favorites.rank', { rank: favorite.rank }).toUpperCase(),
      cardX,
      cardY + cardHeight + 28
    );
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText(favorite.name, cardX, cardY + cardHeight + 52, cardWidth);
  });
}

/**
 * Draws the developer corner of the Minecards picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {object} dev - Developer statistics.
 * @param {{devY: number}} layout - Picture layout.
 * @returns {void}
 */
function drawMinecardsDev(ctx, dev, layout) {
  const x = PADDING;
  const y = layout.devY;
  const width = WIDTH - PADDING * 2;
  const gap = 18;
  const cardWidth = (width - gap * 3) / 4;
  const entries = devCards(dev, (key) => i18n.t(key), formatNumber);
  entries.forEach((entry, index) => {
    const cardX = x + index * (cardWidth + gap);
    drawPanel(ctx, cardX, y, cardWidth, 112, 16);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `600 14px ${FONT}`;
    ctx.fillText(entry.label, cardX + 16, y + 30, cardWidth - 32);
    ctx.fillStyle = COLORS.text;
    ctx.font = `800 28px ${FONT}`;
    ctx.fillText(entry.value, cardX + 16, y + 72, cardWidth - 32);
    if (entry.hint) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 13px ${FONT}`;
      ctx.fillText(entry.hint, cardX + 16, y + 95, cardWidth - 32);
    }
  });
}

/**
/**
 * Draws the major-version timeline of the Minecards picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {Array<object>} timeline - Timeline entries, oldest first.
 * @param {{timelineY: number, timelineHeight: number}} layout - Picture layout.
 * @returns {void}
 */
function drawMinecardsTimeline(ctx, timeline, layout) {
  const x = PADDING;
  const y = layout.timelineY;
  const width = WIDTH - PADDING * 2;
  const entries = Array.isArray(timeline) ? timeline : [];
  drawPanel(ctx, x, y, width, layout.timelineHeight, 18);

  if (entries.length === 0) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(i18n.t('recap.minecards.timeline.empty'), x + 20, y + 50);
    return;
  }

  ctx.strokeStyle = 'rgba(255, 207, 107, 0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 38, y + 22);
  ctx.lineTo(x + 38, y + layout.timelineHeight - 22);
  ctx.stroke();

  entries.forEach((entry, index) => {
    const rowY = y + 36 + index * 46;
    ctx.beginPath();
    ctx.arc(x + 38, rowY - 6, 5, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.gold;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 19px ${FONT}`;
    ctx.fillText(entry.title || entry.version || '', x + 62, rowY, width - 240);

    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillText(formatDay(entry.date), x + width - 20, rowY);
  });
}

/**
 * Draws the gift code panel of a recap picture.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {Array<string>} codes - Gift codes of the page.
 * @param {number} y - Top edge.
 * @returns {void}
 */
function drawGiftCodes(ctx, codes, y) {
  const x = PADDING;
  const width = WIDTH - PADDING * 2;
  drawPanel(ctx, x, y, width, 76, 18);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 18px ${FONT}`;
  const label = i18n.t('recap.gift.label');
  ctx.fillText(label, x + 20, y + 46);
  const labelWidth = ctx.measureText(label).width;
  ctx.fillStyle = COLORS.gold;
  ctx.font = `800 22px ${FONT}`;
  ctx.fillText(codes.join('  ·  '), x + 20 + labelWidth + 14, y + 47, width - 40 - labelWidth - 14);
}

/**
 * Draws the Minecards recap.
 *
 * @param {CanvasRenderingContext2D} ctx - Canvas context.
 * @param {object} data - Minecards export data.
 * @param {{height: number, kpiY: number, setsTitleY: number, setsY: number,
 *   setHeights: Array<number>, favoritesTitleY: number, favoritesY: number,
 *   devTitleY: number, devY: number, timelineTitleY: number, timelineY: number,
 *   timelineHeight: number, giftY: number|null}} layout - Picture layout.
 * @returns {Promise<void>} Resolves once the picture is drawn.
 */
async function drawMinecards(ctx, data, layout) {
  const sets = Array.isArray(data.sets) ? data.sets : [];
  const totalCards = totalCardsOfSets(sets);
  drawHeader(ctx, {
    year: data.year,
    kicker: i18n.t('recap.share.minecardsKicker'),
    period: formatPeriod(data.period),
  });

  drawStats(ctx, [
    { label: i18n.t('recap.minecards.kpi.sets'), value: sets.length },
    { label: i18n.t('recap.minecards.kpi.cards'), value: totalCards },
  ], layout.kpiY, { columns: 2, cardHeight: 112 });

  const width = WIDTH - PADDING * 2;
  drawSectionLabel(ctx, i18n.t('recap.minecards.sets.title'), PADDING, layout.setsTitleY);
  if (sets.length === 0) {
    drawPanel(ctx, PADDING, layout.setsY, width, 54, 16);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(i18n.t('recap.minecards.sets.empty'), PADDING + 20, layout.setsY + 34);
  } else {
    let setY = layout.setsY;
    sets.forEach((set, index) => {
      const height = layout.setHeights[index];
      drawSetPanel(ctx, set, PADDING, setY, width, height);
      setY += height + 16;
    });
  }

  drawSectionLabel(
    ctx,
    i18n.t('recap.minecards.favorites.title'),
    PADDING,
    layout.favoritesTitleY
  );
  await drawMinecardsFavorites(ctx, data.favorites, layout);

  drawSectionLabel(ctx, i18n.t('recap.minecards.dev.title'), PADDING, layout.devTitleY);
  drawMinecardsDev(ctx, data.dev, layout);

  drawSectionLabel(ctx, i18n.t('recap.minecards.timeline.title'), PADDING, layout.timelineTitleY);
  drawMinecardsTimeline(ctx, data.dev?.timeline, layout);

  const giftCodes = Array.isArray(data.giftCodes) ? data.giftCodes : [];
  if (layout.giftY !== null && giftCodes.length > 0) {
    drawGiftCodes(ctx, giftCodes, layout.giftY);
  }

  drawFooter(ctx, layout.height);
}

/**
 * Builds the PNG of a recap.
 *
 * @param {object} data - Export data (`tab`, `year`, `period`, and the tab payload).
 * @returns {Promise<Blob>} The rendered PNG.
 * @throws {TypeError} When the tab is unknown.
 * @throws {Error} When the browser cannot encode the canvas.
 */
export async function buildRecapShareImage(data) {
  const tabs = ['personal', 'global', 'minecards'];
  if (!data || !tabs.includes(data.tab)) {
    throw new TypeError('A recap image needs a personal, global or minecards tab.');
  }
  if (document.fonts?.ready) await document.fonts.ready;

  const layout = data.tab === 'minecards' ? layoutMinecards(data) : layoutFixedRecap(data);
  const height = layout.height;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The canvas context is unavailable.');
  ctx.imageSmoothingEnabled = false;

  drawBackground(ctx, height);
  if (data.tab === 'personal') {
    await drawPersonal(ctx, data, layout);
  } else if (data.tab === 'global') {
    drawGlobal(ctx, data, layout);
  } else {
    await drawMinecards(ctx, data, layout);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error('The recap image could not be encoded.'));
    }, 'image/png');
  });
}

/**
 * Returns the file name of an exported recap.
 *
 * @param {{tab: string, year: number}} data - Export data.
 * @returns {string} The `.png` file name.
 */
export function recapImageFileName(data) {
  return `minecards-recap-${data.tab}-${data.year}.png`;
}

/**
 * Starts the browser download of one blob.
 *
 * @param {Blob} blob - File content.
 * @param {string} fileName - Suggested file name.
 * @returns {void}
 */
export function saveRecapImage(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
