/**
 * Application du thème (sombre / clair) et de la plateforme (twitch / steam)
 * via des attributs sur l'élément racine : le CSS réagit aux variables
 * correspondantes (la plateforme change la palette : violet Twitch ou gris
 * bleu métal Steam).
 */
export function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = normalized;
}

export function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function applyPlatform(platform) {
  const normalized = platform === 'steam' ? 'steam' : 'twitch';
  document.documentElement.dataset.platform = normalized;
}

export function currentPlatform() {
  return document.documentElement.dataset.platform === 'steam' ? 'steam' : 'twitch';
}
