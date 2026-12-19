/**
 * URL de base du backend Cloudflare Worker (GameChartGussr).
 * Un réglage optionnel en localStorage permet de pointer vers une autre
 * instance déployée du worker.
 */
export const DEFAULT_API_BASE_URL =
  'https://mythmega-github-io-backend.jordanmorindev.workers.dev';

const STORAGE_KEY = 'gamechartgussr.apiBaseUrl';

function normalize(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

/** URL personnalisée saisie dans les Réglages (ou chaîne vide). */
export function getConfiguredApiBaseUrl() {
  try {
    return normalize(localStorage.getItem(STORAGE_KEY));
  } catch {
    return '';
  }
}

export function setConfiguredApiBaseUrl(value) {
  const normalized = normalize(value);
  try {
    if (normalized) localStorage.setItem(STORAGE_KEY, normalized);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // stockage indisponible : l'URL par défaut reste utilisée
  }
  return normalized;
}

/** URL réellement utilisée pour appeler le backend. */
export function getApiBaseUrl() {
  return getConfiguredApiBaseUrl() || DEFAULT_API_BASE_URL;
}
