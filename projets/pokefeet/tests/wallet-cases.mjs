/**
 * Cas de test navigateur du porte-monnaie Pokédollars.
 *
 * Le meilleur score Marathon entre dans le solde à l'échelle 1:1 : il remplace
 * la part Marathon de l'XP totale (qui continue de compter pour le niveau) au
 * lieu de s'y ajouter. Une page au profil vierge, avec `pk_best` posé avant le
 * chargement, suffit à vérifier les trois pièges :
 *  - le score est bien crédité (un joueur à 321 de meilleur score gagne 321 P) ;
 *  - il n'est pas compté deux fois (l'XP Marathon reste dans l'XP totale mais
 *    n'ajoute rien au solde) ;
 *  - chaque point supplémentaire vaut exactement 1 P, sans toucher au niveau.
 */

const MARATHON_BALANCE_CASE = {
  name: 'solde — le meilleur score Marathon compte 1:1 dans la monnaie',
  page: '/profile.html',
  // Profil vierge : seuls le score Marathon et le bonus du niveau 1 alimentent
  // le solde. floor(321 / 5) = 64 XP Marathon, niveau 1.
  cookies: { pk_best: '321', pk_best_streak: '0' },
  settle:
    "(() => { const el = document.getElementById('dmWalletBalance'); const text = el ? el.textContent.trim() : ''; return /P$/.test(text) && text !== '0\\u00A0P'; })()",
  checks: [
    {
      name: 'le score Marathon est crédité une seule fois, pas en plus de son XP',
      expression: `(async () => {
        const state = await PokefeetWallet.getState();
        const totalXP = await PokefeetXP.computeTotalXP();
        const marathonXP = PokefeetXP.computeMarathonXP();
        const doubled = totalXP + 321;
        return {
          ok: state.earned === 321 && marathonXP === 64 && state.earned !== doubled,
          detail: 'gagné ' + state.earned + ' P · XP totale ' + totalXP + ' (dont Marathon ' + marathonXP + ') · double compte = ' + doubled
        };
      })()`
    },
    {
      name: 'le solde affiché reprend ce gain et le bonus de niveau',
      expression: `(async () => {
        const state = await PokefeetWallet.getState();
        const shown = (document.getElementById('dmWalletBalance') || {}).textContent || '';
        const expected = PokefeetWallet.formatP(state.balance);
        return {
          ok: shown.trim() === expected && state.balance === state.earned + state.bonus - state.spent,
          detail: shown.trim() + ' / attendu ' + expected + ' (gagné ' + state.earned + ' + bonus ' + state.bonus + ' - dépensé ' + state.spent + ')'
        };
      })()`
    },
    {
      name: 'un point de meilleur score ajoute exactement 1 P',
      expression: `(async () => {
        const before = await PokefeetWallet.getState();
        const xpBefore = await PokefeetXP.computeTotalXP();
        document.cookie = 'pk_best=322;path=/';
        const after = await PokefeetWallet.getState();
        const xpAfter = await PokefeetXP.computeTotalXP();
        return {
          ok: after.balance - before.balance === 1 && after.earned - before.earned === 1 && xpAfter === xpBefore,
          detail: 'solde ' + before.balance + ' → ' + after.balance + ' · gagné ' + before.earned + ' → ' + after.earned + ' · XP ' + xpBefore + ' → ' + xpAfter
        };
      })()`
    },
  ]
};

export const WALLET_CASES = [MARATHON_BALANCE_CASE];
